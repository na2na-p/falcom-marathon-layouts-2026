import { auth, sheets, type sheets_v4 } from '@googleapis/sheets';

import type { LiveSchedulePublisher } from '@/application/live-schedule-publisher';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';
import type { AbortableDelay } from '@/infrastructure/abortable-delay';
import { delayWithAbort } from '@/infrastructure/abortable-delay';
import { reportSanitised } from '@/infrastructure/error-reporting/report-sanitised';
import { buildLiveRows } from '@/infrastructure/live-mirror/build-live-rows';
import type {
  RetryConfig,
  SheetMatrix,
  SheetWriter,
} from '@/infrastructure/live-mirror/live-mirror-gateway';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';

// 将来 bundle shutdown 中の retry abort 等で sleep を即解除できるよう
// signal 引数(任意)を受ける契約に拡張する。既存呼出側は signal を渡さなくても挙動は不変。
type Sleep = AbortableDelay;

// 書込のベストエフォート固定回数リトライ + 指数バックオフ。
// MasterCatalogSource の readWithRetry と対称。再帰で実装し let/破壊的更新を避け、writer/sleep 注入で純粋に検証する。
// 全試行失敗時のみ Result.error(EXTERNAL)を返し、Replicant(SSOT)と表示の継続は呼出側ハンドラの責務(障害遮断)。
const writeWithRetry = async (
  write: SheetWriter,
  rows: SheetMatrix,
  retry: RetryConfig,
  sleep: Sleep,
  attempt: number,
): Promise<Result<void, AppError>> => {
  try {
    await write(rows);
    return ok(undefined);
  } catch (cause) {
    if (attempt >= retry.maxAttempts) {
      reportSanitised(retry.errorReporter, cause, 'live-mirror-gateway');
      return err(
        appError(
          'EXTERNAL',
          `ライブtab への書込に失敗しました(試行 ${attempt} 回)`,
          cause,
        ),
      );
    }
    // 指数バックオフ: baseDelayMs * 2^(attempt-1)。
    await sleep(retry.baseDelayMs * 2 ** (attempt - 1));
    return writeWithRetry(write, rows, retry, sleep, attempt + 1);
  }
};

const defaultSleep: Sleep = delayWithAbort;

// writer/retry/sleep を注入。テストでは writer をモックし sleep を待たない実装に差し替える。
// retry は呼出側が運用ポリシーに沿って明示的に決める (推奨: 本番 {maxAttempts:3, baseDelayMs:数百ms}・
// MasterCatalog と対称・障害遮断)。
export const createLiveMirrorGateway = (
  writeRows: SheetWriter,
  retry: RetryConfig,
): LiveSchedulePublisher => {
  const lastSuccessfulRows: MutableRef<SheetMatrix | undefined> = { current: undefined };
  return {
    mirror: async (entries): ReturnType<LiveSchedulePublisher['mirror']> => {
      const rows = buildLiveRows(entries);
      const previous = lastSuccessfulRows.current;
      if (rows.length === previous?.length && rows.every(
        (row, index) => row.length === previous[index]?.length && row.every(
          (cell, column) => cell === previous[index]?.[column],
        ),
      )) return ok('unchanged');
      const result = await writeWithRetry(writeRows, rows, retry, defaultSleep, 1);
      if (isErr(result)) return result;
      // eslint-disable-next-line functional/immutable-data -- 失敗した行列を比較対象にすると再要求で再試行されないため
      lastSuccessfulRows.current = rows;
      return ok('written');
    },
  };
};

// 書込には spreadsheets スコープ(readonly 不可)。
const WRITE_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

// スプレッドシート ID・タブ gid・認証は config 注入(コード内に直書きしない)。
type LiveSheetsConfig = {
  readonly spreadsheetId: string;
  readonly tabGid: number;
  readonly anchorRangeName?: string;
};

const resolveAnchorStartRow = (
  // eslint-disable-next-line functional/prefer-immutable-types -- Google Sheets API の namedRanges 型に合わせた入力契約
  namedRanges: sheets_v4.Schema$NamedRange[] | undefined,
  anchorRangeName: string | undefined,
  tabGid: number,
): Result<number, string> => {
  if (anchorRangeName === undefined) return ok(1);

  const namedRange = (namedRanges ?? []).find(
    (candidate) =>
      candidate.name === anchorRangeName && candidate.range?.sheetId === tabGid,
  );
  if (namedRange === undefined) {
    return err(
      `名前付き範囲「${anchorRangeName}」が gid=${tabGid} のライブtabに見つかりません`,
    );
  }
  const { startRowIndex, endRowIndex, startColumnIndex, endColumnIndex } =
    namedRange.range ?? {};
  // 境界が欠けた範囲(列全体・行全体の指定)を 1 行目に倒さないのは、手動領域を無言で上書きする
  // より書込失敗を明示する方が安全なため。セル 1 個の指定は 4 つの境界がすべて返る。
  if (
    startRowIndex === undefined ||
    startRowIndex === null ||
    endRowIndex === undefined ||
    endRowIndex === null ||
    startColumnIndex === undefined ||
    startColumnIndex === null ||
    endColumnIndex === undefined ||
    endColumnIndex === null
  ) {
    return err(
      `名前付き範囲「${anchorRangeName}」(gid=${tabGid}) はヘッダ行の A セル 1 個を指定してください(列全体・行全体は不可)`,
    );
  }
  // アンカー行が削除されると範囲は消えずに開始行 = 終了行の空範囲として残る(Sheets 上は #REF!)。
  if (endRowIndex <= startRowIndex) {
    return err(
      `名前付き範囲「${anchorRangeName}」(gid=${tabGid}) の行が削除されています。ヘッダ行の A セルに作り直してください`,
    );
  }
  if (startColumnIndex !== 0) {
    return err(
      `名前付き範囲「${anchorRangeName}」(gid=${tabGid}) はA列を起点にしてください`,
    );
  }
  return ok(startRowIndex + 1);
};

// GoogleAuth + Sheets API クライアントを scope 単位の module-level singleton として保持。
// createSheetsValuesWriter が複数回呼ばれても認証セッション / HTTP keep-alive socket を 1 組に抑える。
// 本ファイルは WRITE_SCOPE 固定のため scope は 1 種類で十分(read 側は別 module の独立 singleton)。
type SheetsApi = ReturnType<typeof sheets>;
type SheetsApiHandle = { current: SheetsApi | undefined };
const apiHandleRef: SheetsApiHandle = { current: undefined };

const getSheetsApi = (): SheetsApi => {
  if (apiHandleRef.current !== undefined) return apiHandleRef.current;
  // 認証は GoogleAuth/ADC。鍵パスは GOOGLE_APPLICATION_CREDENTIALS(環境変数)で供給する。
  const googleAuth = new auth.GoogleAuth({ scopes: [WRITE_SCOPE] });
  const api = sheets({ version: 'v4', auth: googleAuth });
  // eslint-disable-next-line functional/immutable-data -- module-level singleton: 同一 scope の認証/API クライアントを再利用するための内部キャッシュ
  apiHandleRef.current = api;
  return api;
};

// 列上限。ミラー列数を十分に覆う固定上限で、残骸 clear の右端に使う。
const LAST_COLUMN = 'Z';

// 1 始まりの列番号 → A..Z の列記号。ミラー列数は LAST_COLUMN に収まる前提で、超える場合は右側 clear を省く。
const toColumnLetter = (index: number): string | undefined =>
  index >= 1 && index <= 26 ? String.fromCharCode(64 + index) : undefined;

const shouldClearBelow = (
  start: number,
  rowCount: number | null | undefined,
  rowsLength: number,
): boolean => rowCount === undefined || rowCount === null || start + rowsLength <= rowCount;

const shouldClearRight = (
  width: number,
  columnCount: number | null | undefined,
): boolean => columnCount === undefined || columnCount === null || width + 1 <= columnCount;

// update だけで済ませないのは、update が payload の覆うセルしか上書きせず、スケジュールが縮むと旧行が
// 直下に・列が減ると旧列が右側に残るため。前回の行数・列数を read-back しないのは、ライブtabを片方向
// ミラーに限定し、公開用の手動領域を値の推測で壊さないため。
// 開始セルが update 前の grid 外になる clear を省くのは、そこに残骸があり得ない一方で Sheets API が
// grid 外開始の clear を拒否し、書込全体が失敗扱いになるため。grid の大きさをセル値から推測せず
// metadata に頼るのも、同じく読み戻しを避けるため。
// 名前付き範囲が見つからないときに1行目へ倒さないのは、手動領域を無言で上書きするより書込失敗を明示する方が安全なため。
// 認証/API クライアントは module-level singleton (getSheetsApi) 経由で再利用する。
export const createSheetsValuesWriter = (
  config: LiveSheetsConfig,
): SheetWriter => {
  const api = getSheetsApi();

  return async (rows) => {
    const meta = await api.spreadsheets.get({
      spreadsheetId: config.spreadsheetId,
    });
    const liveTab = (meta.data.sheets ?? []).find(
      (sheet) => sheet.properties?.sheetId === config.tabGid,
    );
    const title = liveTab?.properties?.title;
    if (liveTab === undefined || title === undefined || title === null) {
      throw new Error(`gid=${config.tabGid} のライブtab が見つかりません`);
    }
    const anchorResult = resolveAnchorStartRow(
      meta.data.namedRanges,
      config.anchorRangeName,
      config.tabGid,
    );
    if (!anchorResult.success) throw new Error(anchorResult.error);
    const start = anchorResult.data;
    const gridProperties = liveTab.properties?.gridProperties;
    const rowCount = gridProperties?.rowCount;
    const columnCount = gridProperties?.columnCount;
    // clear を先に行わないのは、更新途中の表示を一時的に壊さないため。
    await api.spreadsheets.values.update({
      spreadsheetId: config.spreadsheetId,
      range: `'${title}'!A${start}`,
      valueInputOption: 'USER_ENTERED',
      // Sheets API は可変 string[][] を要求するため
      requestBody: { values: rows.map((row) => [...row]) },
    });
    // clear の失敗は update と同様 throw で上位(リトライ/Result 変換)に伝播させ、握り潰さない。
    if (shouldClearBelow(start, rowCount, rows.length)) {
      await api.spreadsheets.values.clear({
        spreadsheetId: config.spreadsheetId,
        range: `'${title}'!A${start + rows.length}:${LAST_COLUMN}`,
      });
    }
    const width = rows[0]?.length ?? 0;
    const rightColumn = toColumnLetter(width + 1);
    if (rightColumn === undefined || rows.length === 0 || !shouldClearRight(width, columnCount)) return;
    await api.spreadsheets.values.clear({
      spreadsheetId: config.spreadsheetId,
      range: `'${title}'!${rightColumn}${start}:${LAST_COLUMN}${start + rows.length - 1}`,
    });
  };
};
