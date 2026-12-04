import { auth, sheets } from '@googleapis/sheets';

import type {
  MasterCatalogSource,
  MasterCatalogResult,
} from '@/application/master-catalog-source';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';
import type { AbortableDelay } from '@/infrastructure/abortable-delay';
import { delayWithAbort } from '@/infrastructure/abortable-delay';
import { reportSanitised } from '@/infrastructure/error-reporting/report-sanitised';
import type {
  MasterSheets,
  RetryConfig,
  SheetMatrix,
  SheetValuesReader,
} from '@/infrastructure/master-catalog/master-catalog-gateway';
import { parseMasterRows } from '@/infrastructure/master-catalog/parse-master-rows';

// 終了時にリトライ待機が残らないよう、待機中でも中断できる型を使う。
type Sleep = AbortableDelay;

const defaultSleep: Sleep = delayWithAbort;

// 読取の固定回数リトライ + 指数バックオフ。
// LiveSchedulePublisher の writeWithRetry と対称。再帰で実装し let/破壊的更新を避け、reader/sleep 注入で純粋に検証する。
// 読取は idempotent(タイムスタンプ等を変えない)ためリトライ安全。
const readWithRetry = async (
  read: SheetValuesReader,
  retry: RetryConfig,
  sleep: Sleep,
  attempt: number,
): Promise<Result<MasterSheets, AppError>> => {
  try {
    const masterSheets = await read();
    return ok(masterSheets);
  } catch (cause) {
    if (attempt >= retry.maxAttempts) {
      reportSanitised(retry.errorReporter, cause, 'master-catalog-gateway');
      return err(
        appError(
          'EXTERNAL',
          `マスタtab の読取に失敗しました(試行 ${attempt} 回)`,
          cause,
        ),
      );
    }
    // 指数バックオフ: baseDelayMs * 2^(attempt-1)。
    await sleep(retry.baseDelayMs * 2 ** (attempt - 1));
    return readWithRetry(read, retry, sleep, attempt + 1);
  }
};

// 読取(IO)と変換(純粋)を分離。reader を注入することでテストでは Sheets をモックする。
// retry は呼出側が運用ポリシーに沿って明示的に決める (推奨: 本番 {maxAttempts:3, baseDelayMs:数百ms}・
// LiveMirror と対称)。
export const createMasterCatalogGateway = (
  readValues: SheetValuesReader,
  retry: RetryConfig,
): MasterCatalogSource => ({
  fetchMaster: async (): Promise<Result<MasterCatalogResult, AppError>> => {
    const readResult = await readWithRetry(readValues, retry, defaultSleep, 1);
    if (!readResult.success) return readResult;
    return parseMasterRows(readResult.data.master, readResult.data.performer);
  },
});

const READONLY_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';

// スプレッドシート ID・タブ gid・認証は config 注入(コード内に ID/鍵パスを直書きしない)。
// タブは gid で指定し、タブ名は metadata から解決する(名前の変更や並び替えに影響されない)。
// performerTabGid 未指定時は 'performer' という名前のタブを読む。
type MasterSheetsConfig = {
  readonly spreadsheetId: string;
  readonly masterTabGid?: number;
  readonly performerTabGid?: number;
};

// masterTabGid 未指定時のマスタtab。スプレッドシート作成時の先頭タブが gid=0 になる。
const DEFAULT_MASTER_TAB_GID = 0;

// 呼び出すたびに認証セッションや HTTP keep-alive socket が増えないよう、クライアントを再利用する。
// 読み取り専用スコープに固定されているため、書き込み側のクライアントとは共有しない。
type SheetsApi = ReturnType<typeof sheets>;
type SheetsApiHandle = { current: SheetsApi | undefined };
const apiHandleRef: SheetsApiHandle = { current: undefined };

const getSheetsApi = (): SheetsApi => {
  if (apiHandleRef.current !== undefined) return apiHandleRef.current;
  // 認証は GoogleAuth/ADC。鍵パスは GOOGLE_APPLICATION_CREDENTIALS(環境変数)で供給する。
  const googleAuth = new auth.GoogleAuth({ scopes: [READONLY_SCOPE] });
  const api = sheets({ version: 'v4', auth: googleAuth });
  // eslint-disable-next-line functional/immutable-data -- 同一スコープの認証/API クライアントを再利用するため
  apiHandleRef.current = api;
  return api;
};

// FORMATTED_VALUE のセルは文字列/数値/真偽値のみを想定。想定外(オブジェクト等)は空扱い。
const cellToString = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return '';
};

// Sheets values API の戻り値は型が緩い(any 由来)ため unknown 経由で文字列行列に正規化する。
const toSheetMatrix = (values: unknown): SheetMatrix =>
  Array.isArray(values)
    ? values.map((row) => (Array.isArray(row) ? row.map(cellToString) : []))
    : [];

// performer tab(A=名前 / B=X / C=配信先)の既定タブ名。gid 未指定のシートとの後方互換用。
const PERFORMER_TAB_TITLE = 'performer';

type SheetMeta = { readonly properties?: { readonly sheetId?: number | null; readonly title?: string | null } | null };

// gid からタブ名を解決する。該当タブが無ければ gid と役割名入りの例外にする
// (マスタ / performer で同じ規則を 1 か所に持つ。gid 未指定時の既定は呼出側の関心)。
const resolveTabTitle = (
  sheetsMeta: readonly SheetMeta[],
  role: string,
  gid: number,
): string => {
  const title =
    sheetsMeta.find((sheet) => sheet.properties?.sheetId === gid)?.properties
      ?.title ?? undefined;
  if (title === undefined) {
    throw new Error(`gid=${gid} の${role}が見つかりません`);
  }
  return title;
};

// 実 Sheets からの読取。マスタtab / performer tab の名前は gid から metadata で解決しタブ名直書きを避ける。
// 両タブは 1 回の batchGet でまとめて取得し API 往復を 1 回に抑える。
export const createSheetsValuesReader = (
  config: MasterSheetsConfig,
): SheetValuesReader => {
  const api = getSheetsApi();
  const masterTabGid = config.masterTabGid ?? DEFAULT_MASTER_TAB_GID;

  return async () => {
    const meta = await api.spreadsheets.get({
      spreadsheetId: config.spreadsheetId,
    });
    const sheetsMeta = meta.data.sheets ?? [];
    const masterTitle = resolveTabTitle(sheetsMeta, 'マスタtab', masterTabGid);
    // performer は gid 未指定なら既定タブ名を直接使う(metadata 解決を要しない)。
    const performerTitle =
      config.performerTabGid === undefined
        ? PERFORMER_TAB_TITLE
        : resolveTabTitle(sheetsMeta, 'performer tab', config.performerTabGid);
    const response = await api.spreadsheets.values.batchGet({
      spreadsheetId: config.spreadsheetId,
      ranges: [masterTitle, performerTitle],
      valueRenderOption: 'FORMATTED_VALUE',
    });
    // valueRanges は ranges と同順。0=マスタtab・1=performer tab。
    const valueRanges = response.data.valueRanges ?? [];
    return {
      master: toSheetMatrix(valueRanges[0]?.values),
      performer: toSheetMatrix(valueRanges[1]?.values),
    };
  };
};
