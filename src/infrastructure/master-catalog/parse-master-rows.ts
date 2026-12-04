import type { MasterCatalogResult } from '@/application/master-catalog-source';
import { createAspectRatio } from '@/domain/game/aspect-ratio';
import type { CreateGameParams } from '@/domain/game/game';
import { Game } from '@/domain/game/game';
import type { CreatePerformerParams } from '@/domain/performer/performer';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';
import type { SheetMatrix } from '@/infrastructure/master-catalog/master-catalog-gateway';
import { parseScheduleEndingImport } from '@/infrastructure/master-catalog/schedule-ending-import-parser';
import { parseDurationToSeconds } from '@/infrastructure/master-catalog/sheet-duration-parser';
import { parseScheduledTime } from '@/infrastructure/master-catalog/sheet-scheduled-time-parser';

// 確定列マッピング: ヘッダはセル内容で検出するため列位置はヘッダ行から解決する。
// '種別' は MUST 列(欠落で取込全体を VALIDATION 停止)。'時間(JST)'・'アスペクト比' は任意列(値 -1 = 列無し)。
type ColumnIndex = {
  readonly title: number;
  readonly category: number;
  readonly console: number;
  readonly est: number;
  readonly prep: number;
  readonly runner: number;
  readonly commentator: number;
  readonly kind: number;
  // 時間(JST) 列が無いシートでも取込を継続できるよう任意列とする(値 -1 = 列無し)。
  readonly scheduledTime: number;
  // アスペクト比 列が無いシートでも取込を継続できるよう任意列とする(値 -1 = 列無し・既定 16:9)。
  readonly aspectRatio: number;
};

const cellAt = (row: readonly string[], index: number): string =>
  index < 0 ? '' : (row[index] ?? '').trim();

// 種別セル('バックアップ')を boolean に解釈する。空 / 'schedule' / その他文字列は schedule(false)。
// 表記ゆれ抑止のため厳密一致のみ true 扱いとする(Domain 用語確定: 「バックアップ」のみ使用)。
const parseIsBackup = (raw: string): boolean => raw.trim() === 'バックアップ';

const splitNames = (raw: string): readonly string[] =>
  raw
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');

// performer tab 由来の出演者 SNS 情報。空セルは undefined で持ち、注入時にキーごと省略する。
type PerformerSnsInfo = {
  readonly x: string | undefined;
  readonly streamingChannel: string | undefined;
};

// 表示名 → SNS 情報の索引。走者/解説の名前一致で SNS を引き当てる。
type PerformerDirectory = ReadonlyMap<string, PerformerSnsInfo>;

// performer tab の列位置(A=名前 / B=X / C=配信先)。マスタtab と異なりヘッダ検出は行わず固定列で読む。
const PERFORMER_NAME_COL = 0;
const PERFORMER_X_COL = 1;
const PERFORMER_CHANNEL_COL = 2;

const blankToUndefined = (value: string): string | undefined =>
  value === '' ? undefined : value;

// performer tab 行列を 名前 → SNS情報 の索引に畳む。名前空の行(見出し含む)は除外する。
// 見出し行があっても実在しない名前として index に載るだけで走者照合には影響しない。
const buildPerformerDirectory = (rows: SheetMatrix): PerformerDirectory =>
  new Map(
    rows.flatMap((row) => {
      const name = cellAt(row, PERFORMER_NAME_COL);
      if (name === '') return [];
      return [
        [
          name,
          {
            x: blankToUndefined(cellAt(row, PERFORMER_X_COL)),
            streamingChannel: blankToUndefined(cellAt(row, PERFORMER_CHANNEL_COL)),
          },
        ] as const,
      ];
    }),
  );

// FNV-1a による安定ハッシュ(マスタに ID 列が無いため安定生成に用いる)。
const fnv1aHex = (input: string): string =>
  Array.from(input)
    .reduce(
      (hash, ch) => Math.imul(hash ^ (ch.codePointAt(0) ?? 0), 0x01000193) >>> 0,
      0x811c9dc5,
    )
    .toString(16)
    .padStart(8, '0');

const toGameId = (title: string, category: string): string =>
  `game-${fnv1aHex(`${title}|${category}`)}`;

// マスタに ID 列が無いため PerformerId も安定生成する(GameId と同方針)。
// 同名・同役割でも集約内で一意になるよう列内の並び index も鍵に含める。
const toPerformerId = (
  gameId: string,
  role: string,
  index: number,
  displayName: string,
): string => `performer-${fnv1aHex(`${gameId}|${role}|${index}|${displayName}`)}`;

// 走者(runner)を先・解説者(commentator)を後に並べ、各々へ安定 PerformerId を付与する。
// 表示名が performer directory に一致すれば X / 配信先を注入し、不一致なら未注入(undefined)のまま。
const toPerformerParams = (
  gameId: string,
  runnerCell: string,
  commentatorCell: string,
  directory: PerformerDirectory,
): readonly CreatePerformerParams[] => {
  const named = [
    ...splitNames(runnerCell).map((displayName) => ({
      displayName,
      role: 'runner' as const,
    })),
    ...splitNames(commentatorCell).map((displayName) => ({
      displayName,
      role: 'commentator' as const,
    })),
  ];
  return named.map((performer, index) => {
    const sns = directory.get(performer.displayName);
    return {
      id: toPerformerId(gameId, performer.role, index, performer.displayName),
      displayName: performer.displayName,
      role: performer.role,
      // exactOptionalPropertyTypes 下では空のとき該当キー自体を持たせない。
      ...(sns?.x !== undefined ? { x: sns.x } : {}),
      ...(sns?.streamingChannel !== undefined
        ? { streamingChannel: sns.streamingChannel }
        : {}),
    };
  });
};

const findHeaderRowIndex = (rows: SheetMatrix): number =>
  rows.findIndex(
    (row) =>
      row.some((c) => c.includes('ゲームタイトル')) &&
      row.some((c) => c.trim() === '走者') &&
      row.some((c) => c.trim() === '予定時間'),
  );

// ヘッダで MUST 列が 1 つでも欠ければ取込全体を VALIDATION で停止する(fail-fast)。
// '種別' は MUST(欠落=ヘッダ不正)。'時間(JST)' は任意(無くても全 schedule の挿入順扱いで継続)。
const REQUIRED_COLUMN_KEYS = [
  'title',
  'category',
  'console',
  'est',
  'prep',
  'runner',
  'commentator',
  'kind',
] as const satisfies readonly (keyof ColumnIndex)[];

const buildColumnIndex = (
  header: readonly string[],
): Result<ColumnIndex, AppError> => {
  const index = {
    title: header.findIndex((c) => c.includes('ゲームタイトル')),
    category: header.findIndex((c) => c.trim() === 'カテゴリ'),
    console: header.findIndex((c) => c.trim() === '機種'),
    est: header.findIndex((c) => c.trim() === '予定時間'),
    prep: header.findIndex((c) => c.trim() === '準備時間'),
    runner: header.findIndex((c) => c.trim() === '走者'),
    commentator: header.findIndex((c) => c.trim() === '解説者'),
    kind: header.findIndex((c) => c.trim() === '種別'),
    scheduledTime: header.findIndex((c) => c.trim() === '時間(JST)'),
    aspectRatio: header.findIndex((c) => c.trim() === 'アスペクト比'),
  } as const satisfies ColumnIndex;
  const missing = REQUIRED_COLUMN_KEYS.filter((key) => index[key] < 0);
  if (missing.length > 0) {
    return err(
      appError('VALIDATION', `必要な列が見つかりません: ${missing.join(', ')}`),
    );
  }
  return ok(index);
};

// 1行の判定結果。
// - ignored: 非ゲーム行(意図的除外。スキップ情報にも載せない)
// - skipped : ゲーム行だが行レベルの不備で取込不可(理由付きで収集し全体は abort しない)
// - game    : 取込成功(scheduledTime と isBackup を併走させる・どちらも Game 集約外の関心)
type RowOutcome =
  | { readonly kind: 'ignored' }
  | {
      readonly kind: 'skipped';
      readonly gameId: string;
      readonly title: string;
      readonly reason: string;
    }
  | {
      readonly kind: 'game';
      readonly game: Game;
      // 時刻列が解釈できた場合のみ ISO 8601 で保持する(LiveSchedule 自動生成で使用)。
      readonly scheduledTime: string | undefined;
      // 「種別=バックアップ」由来の進行属性。Game 集約には属さず post-trigger で ProgressEntry.isBackup に反映する。
      readonly isBackup: boolean;
      // 取込は成功したが既定補正(不正なアスペクト比を既定 16:9 で代替した等)を行った場合の警告。無ければ undefined。
      readonly warning: string | undefined;
    };

// アスペクト比セルを Game の aspectRatio param と警告に解く。
// - 空 / 列無し: param 省略(集約が既定 16:9 を補う)・無警告。
// - 列挙内の値(16:9 / 4:3 / 21:9 / 8:5): 検証済み値をそのまま param へ渡す。
// - 非空の不正値: 行を落とさず param 省略(既定 16:9)とし、既定補正した旨を警告として可視化する。
type AspectResolution = {
  readonly param: string | undefined;
  readonly warning: string | undefined;
};

const resolveAspectRatioCell = (raw: string): AspectResolution => {
  if (raw === '') return { param: undefined, warning: undefined };
  const validated = createAspectRatio(raw);
  if (validated.success) return { param: validated.data, warning: undefined };
  return {
    param: undefined,
    warning: `アスペクト比が不正 (${raw}) のため 16:9 として取込`,
  };
};

const toRowOutcome = (
  row: readonly string[],
  col: ColumnIndex,
  directory: PerformerDirectory,
): RowOutcome => {
  const title = cellAt(row, col.title);
  const category = cellAt(row, col.category);
  const runner = cellAt(row, col.runner);
  const commentator = cellAt(row, col.commentator);
  // タイトル空(完全な空行・見出し行など明らかな非データ行)は無警告で除外する(誤検知でノイズを増やさない)。
  if (title === '') {
    return { kind: 'ignored' };
  }
  // タイトルのない行は既存ゲームの ID を復元できないため、保持対象を推測しない。
  const gameId = toGameId(title, category);
  // 走者もカテゴリも空の行は取り込まない。解説者だけ在る「解説のみ」行は編成漏れの疑いがあるため、
  // silent drop せず走者不在としてスキップ理由付きで可視化する。解説者も無い行(区切り見出し等)は無警告除外。
  if (runner === '' && category === '') {
    return commentator === ''
      ? { kind: 'ignored' }
      : { kind: 'skipped', gameId, title, reason: '走者がいないためスキップ' };
  }

  const est = parseDurationToSeconds(cellAt(row, col.est));
  if (!est.success) {
    return { kind: 'skipped', gameId, title, reason: `予定時間の解析に失敗: ${est.error}` };
  }
  const prep = parseDurationToSeconds(cellAt(row, col.prep));
  if (!prep.success) {
    return { kind: 'skipped', gameId, title, reason: `準備時間の解析に失敗: ${prep.error}` };
  }
  const platformName = cellAt(row, col.console);
  const isBackup = parseIsBackup(cellAt(row, col.kind));
  const scheduledTime = parseScheduledTime(cellAt(row, col.scheduledTime));
  const aspect = resolveAspectRatioCell(cellAt(row, col.aspectRatio));
  const params: CreateGameParams = {
    id: gameId,
    title,
    estimateSeconds: est.data,
    defaultPrepSeconds: prep.data,
    performers: toPerformerParams(gameId, runner, commentator, directory),
    // exactOptionalPropertyTypes 下では空のとき該当キー自体を持たせない。
    ...(category !== '' ? { category } : {}),
    ...(platformName !== '' ? { platform: platformName } : {}),
    ...(aspect.param !== undefined ? { aspectRatio: aspect.param } : {}),
  };
  // 不変条件の検証・VO 生成は集約に委譲する(取込側は raw を渡すのみ)。
  // 走者0・予定時間0 等の実データ不備はここで VALIDATION となるが、全体 abort せずスキップ収集する。
  const created = Game.create(params);
  if (!created.success) {
    return { kind: 'skipped', gameId, title, reason: created.error.message };
  }
  return {
    kind: 'game',
    game: created.data,
    scheduledTime,
    isBackup,
    warning: aspect.warning,
  };
};

// セル行列 → 収集できた Game 配列 + スキップ情報 + 予定開始時刻情報。
// 行レベルの不備(不変条件違反・時間解析失敗)はスキップして収集し、取込自体の失敗
// (ヘッダ不正・空でない非マスタ等)のみ Result.error とする(運用堅牢性のため)。
export const parseMasterRows = (
  rows: SheetMatrix,
  performerRows: SheetMatrix,
): Result<MasterCatalogResult, AppError> => {
  if (rows.length === 0)
    return ok({
      games: [],
      skipped: [],
      skippedGameIds: [],
      warnings: [],
      scheduledTimings: [],
      backupGameIds: [],
      scheduleEnding: null,
    });

  const headerRowIndex = findHeaderRowIndex(rows);
  if (headerRowIndex < 0) {
    return err(appError('VALIDATION', 'ヘッダ行が見つかりません'));
  }
  const header = rows[headerRowIndex] ?? [];
  const columns = buildColumnIndex(header);
  if (!columns.success) return columns;

  // performer tab を索引化し、走者/解説名一致で SNS 情報を注入する。
  const directory = buildPerformerDirectory(performerRows);

  const ending = parseScheduleEndingImport(rows, headerRowIndex, columns.data);

  // ヘッダ直後を先頭に各データ行を判定。rowNumber はシート実位置(1始まり)で原因行を特定可能にする。
  const outcomes = rows.slice(headerRowIndex + 1).map((row, offset) => ({
    rowNumber: headerRowIndex + 1 + offset + 1,
    outcome: headerRowIndex + offset + 2 === ending.rowNumber
      ? { kind: 'ignored' as const }
      : toRowOutcome(row, columns.data, directory),
  }));

  // 同一 GameId(タイトル+カテゴリが同じ)が複数行にあるとき、GameCatalog の後勝ちに合わせ最後の行を採用する。
  // new Map(entries) は同一キーで後の値が勝つため、GameId → 採用する(最後の)game 行の outcomes index を得る。
  const adoptedIndexById: ReadonlyMap<string, number> = new Map(
    outcomes.flatMap((entry, index) =>
      entry.outcome.kind === 'game'
        ? [[entry.outcome.game.id, index] as const]
        : [],
    ),
  );

  // games / scheduledTimings / backupGameIds はいずれも採用行(その GameId の最後の game 行)のみから
  // 構成し、GameId を一意にする(集計の過大計上を防ぐ)。
  const games = outcomes.flatMap((entry, index) =>
    entry.outcome.kind === 'game' &&
    adoptedIndexById.get(entry.outcome.game.id) === index
      ? [entry.outcome.game]
      : [],
  );
  const skipped = outcomes.flatMap((entry, index) => {
    if (entry.outcome.kind === 'skipped') {
      return [
        {
          rowNumber: entry.rowNumber,
          title: entry.outcome.title,
          reason: entry.outcome.reason,
        },
      ];
    }
    // 採用しない重複行(その GameId の最後でない game 行)は暗黙の後勝ちにせず理由付きで可視化する。
    if (
      entry.outcome.kind === 'game' &&
      adoptedIndexById.get(entry.outcome.game.id) !== index
    ) {
      return [
        {
          rowNumber: entry.rowNumber,
          title: entry.outcome.game.title,
          reason: '同一ゲーム(タイトル+カテゴリ)の重複行のため後の行を採用しました',
        },
      ];
    }
    return [];
  });
  const skippedGameIds = [...new Set(outcomes.flatMap((entry) =>
    entry.outcome.kind === 'skipped' ? [entry.outcome.gameId] : [],
  ))];
  // 時刻列が解釈できた採用行のみ scheduledTimings に積む(undefined は LiveSchedule 自動生成で末尾扱い)。
  const scheduledTimings = outcomes.flatMap((entry, index) =>
    entry.outcome.kind === 'game' &&
    adoptedIndexById.get(entry.outcome.game.id) === index &&
    entry.outcome.scheduledTime !== undefined
      ? [
          {
            gameId: entry.outcome.game.id,
            scheduledTime: entry.outcome.scheduledTime,
          },
        ]
      : [],
  );
  // 「種別=バックアップ」と判定された採用行の GameId のみ集約する(post-trigger で ProgressEntry.isBackup を立てるのに使う)。
  const backupGameIds = outcomes.flatMap((entry, index) =>
    entry.outcome.kind === 'game' &&
    adoptedIndexById.get(entry.outcome.game.id) === index &&
    entry.outcome.isBackup
      ? [entry.outcome.game.id]
      : [],
  );
  // 既定補正の警告は採用行(その GameId の最後の game 行)からのみ集める。非採用の重複行は既に
  // 重複理由で skipped に載るため、二重計上と rowNumber キー衝突を避けて採用行に限定する。
  const warnings = outcomes.flatMap((entry, index) =>
    entry.outcome.kind === 'game' &&
    adoptedIndexById.get(entry.outcome.game.id) === index &&
    entry.outcome.warning !== undefined
      ? [
          {
            rowNumber: entry.rowNumber,
            title: entry.outcome.game.title,
            reason: entry.outcome.warning,
          },
        ]
      : [],
  );
  return ok({
    games,
    skipped: [...skipped, ...ending.skipped],
    skippedGameIds,
    warnings,
    scheduledTimings,
    backupGameIds,
    scheduleEnding: ending.scheduleEnding,
  });
};
