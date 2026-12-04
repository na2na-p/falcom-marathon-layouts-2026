import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PerformerDTO } from '@/domain/performer/performer';
import { delayWithAbort } from '@/infrastructure/abortable-delay';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { createMasterCatalogGateway } from '@/infrastructure/master-catalog/google-sheets-master-catalog-gateway';
import type {
  RetryConfig,
  SheetMatrix,
  SheetValuesReader,
} from '@/infrastructure/master-catalog/master-catalog-gateway';

// 実マスタtab(公開スケジュール)の構造を再現したヘッダ。先頭の空列やタブ名ズレに依存せず
// ヘッダはセル内容で検出する設計のため、実シート同様に先頭2列を空で並べる。
// '種別' 列は MUST(parse-master-rows の REQUIRED_COLUMN_KEYS)。
vi.mock('@/infrastructure/abortable-delay', { spy: true });
afterEach(() => { vi.mocked(delayWithAbort).mockRestore(); });

const createGateway = (
  operation: SheetValuesReader,
  retry: Parameters<typeof createMasterCatalogGateway>[1],
  sleep?: typeof delayWithAbort,
): ReturnType<typeof createMasterCatalogGateway> => {
  if (sleep !== undefined) vi.mocked(delayWithAbort).mockImplementation(sleep);
  return createMasterCatalogGateway(operation, retry);
};

const HEADER_ROW: readonly string[] = [
  '',
  '',
  'Url',
  '時間(JST)',
  'ゲームタイトル（日本語用）※全角スペース使用禁止',
  'カテゴリ',
  '走者',
  '解説者',
  'RTA\n経験',
  '予定時間',
  '準備時間',
  '機種',
  'Game title',
  'bid\nwar',
  '種別',
  // 任意列。ヘッダはセル内容で検出するため末尾に足しても既存列の解決へ影響しない。
  'アスペクト比',
];

// data 行ビルダ(列順は実シートに一致)。
const dataRow = (cells: {
  readonly time?: string;
  readonly title: string;
  readonly category?: string;
  readonly runner?: string;
  readonly commentator?: string;
  readonly rtaExp?: string;
  readonly est?: string;
  readonly prep?: string;
  readonly console?: string;
  readonly kind?: string;
  readonly aspectRatio?: string;
}): readonly string[] => [
  '',
  '',
  '',
  cells.time ?? '',
  cells.title,
  cells.category ?? '',
  cells.runner ?? '',
  cells.commentator ?? '',
  cells.rtaExp ?? '',
  cells.est ?? '',
  cells.prep ?? '',
  cells.console ?? '',
  '',
  '',
  cells.kind ?? '',
  cells.aspectRatio ?? '',
];

// 出演者 DTO を {displayName, role} 形へ畳む(安定生成 PerformerId に依存せず検証する)。
const nameAndRole = (
  performers: readonly PerformerDTO[],
): readonly { readonly displayName: string; readonly role: string }[] =>
  performers.map((p) => ({ displayName: p.displayName, role: p.role }));

// Sheets 読取をモックするファクトリ(ネットワークに触れない)。
// performer tab は省略可(既定は空)。SNS 注入を検証するテストのみ第2引数で渡す。
const createMockReader =
  (master: SheetMatrix, performer: SheetMatrix = []): SheetValuesReader =>
  () =>
    Promise.resolve({ master, performer });

const createThrowingReader =
  (message: string): SheetValuesReader =>
  () =>
    Promise.reject(new Error(message));

// 取込本体テスト共通のリトライ無し設定(リトライ挙動の検証は「読取リトライ」describe で別途行う)。
const TEST_NO_RETRY: RetryConfig = { errorReporter: NOOP_ERROR_REPORTER, maxAttempts: 1, baseDelayMs: 0 };

describe('MasterCatalogSource', () => {
  it('最後の走者とカテゴリがない行だけをエンディングとして取り込む', async () => {
    const gateway = createGateway(createMockReader([
      HEADER_ROW,
      dataRow({ title: 'オープニング', est: '0:10:00', prep: '0:10' }),
      dataRow({ title: 'ゲーム', category: 'Any%', runner: '走者', est: '1:00:00', prep: '0:05' }),
      dataRow({ title: 'エンディング', commentator: '解説者', time: '2026/06/21 21:00', est: '0:10:00', prep: '0:10' }),
    ]), TEST_NO_RETRY);
    const result = await gateway.fetchMaster();
    expect(result.success).toBe(true);
    if (!result.success) throw new Error('取込失敗');
    expect(result.data.games).toHaveLength(1);
    expect(result.data.scheduleEnding).toMatchObject({ title: 'エンディング', estimateSeconds: 600, prepTimeSeconds: 600, scheduledTime: '2026-06-21T12:00:00.000Z' });
    expect(result.data.skipped).toEqual([]);
  });

  it('末尾がゲームのときオープニングをエンディングとして取り込まない', async () => {
    const gateway = createGateway(createMockReader([
      HEADER_ROW,
      dataRow({ title: 'オープニング', est: '0:10:00', prep: '0:10' }),
      dataRow({ title: 'ゲーム', category: 'Any%', runner: '走者', est: '1:00:00', prep: '0:05' }),
    ]), TEST_NO_RETRY);
    const result = await gateway.fetchMaster();
    if (!result.success) throw new Error('取込失敗');
    expect(result.data.scheduleEnding).toBeNull();
    expect(result.data.skipped).toEqual([]);
  });

  it.each([{ est: '不正', prep: '0:10', reason: '予定時間' }, { est: '0:10:00', prep: '不正', reason: '準備時間' }, { est: '-0:10:00', prep: '0:10', reason: '予定時間' }, { est: '0:10:00', prep: '-0:10', reason: '準備時間' }])('末尾行の $reason が不正なら理由付きで除外する', async ({ est, prep, reason }) => {
    const gateway = createGateway(
      createMockReader([HEADER_ROW, dataRow({ title: 'エンディング', commentator: '解説者', est, prep })]),
      TEST_NO_RETRY,
    );
    const result = await gateway.fetchMaster();
    if (!result.success) throw new Error('取込失敗');
    expect(result.data.scheduleEnding).toBeNull();
    expect(result.data.skipped).toHaveLength(1);
    expect(result.data.skipped[0]?.title).toBe('エンディング');
    expect(result.data.skipped[0]?.reason).toContain(reason);
  });

  describe('fetchMaster', () => {
    it('単独走者の行を runner 1名の Game に変換できる', async () => {
      const gateway = createGateway(
        createMockReader([
          HEADER_ROW,
          dataRow({
            title: 'Sifu',
            category: 'NG+',
            runner: 'DummyA',
            est: '0:25:00',
            prep: '0:09:01',
            console: 'PC',
          }),
        ]),
        TEST_NO_RETRY,
      );

      const result = await gateway.fetchMaster();

      expect(result.success).toBe(true);
      if (!result.success) return;
      expect(result.data.games).toHaveLength(1);
      expect(result.data.skipped).toEqual([]);
      const game = result.data.games[0]?.toSnapshot();
      expect(game?.title).toBe('Sifu');
      expect(game?.category).toBe('NG+');
      expect(game?.platform).toBe('PC');
      expect(game?.estimateSeconds).toBe(25 * 60 + 0);
      expect(game?.defaultPrepSeconds).toBe(9 * 60 + 1);
      expect(nameAndRole(game?.performers ?? [])).toEqual([
        { displayName: 'DummyA', role: 'runner' },
      ]);
    });

    it('時:分の2要素表記(Sheets の秒省略表示)は h:mm として解釈し秒へ換算する', async () => {
      // 2要素は Sheets の秒省略表示(h:mm)。mm:ss(分:秒)として読むと "0:10" が 10 秒になってしまう。
      // マラソンの所要時間・準備時間は分が最小粒度で運用されるため、2要素は h:mm として解釈する。
      const gateway = createGateway(
        createMockReader([
          HEADER_ROW,
          dataRow({
            title: 'TwoPartHourMinute',
            category: 'Any%',
            runner: 'R1',
            est: '1:30',
            prep: '0:10',
          }),
        ]),
        TEST_NO_RETRY,
      );

      const result = await gateway.fetchMaster();

      expect(result.success).toBe(true);
      if (!result.success) return;
      const game = result.data.games[0]?.toSnapshot();
      // "1:30" = 1時間30分 = 5400秒(mm:ss なら 90 秒になってしまう)。
      expect(game?.estimateSeconds).toBe(1 * 3600 + 30 * 60);
      // "0:10" = 0時間10分 = 600秒(mm:ss なら 10 秒になってしまう)。
      expect(game?.defaultPrepSeconds).toBe(10 * 60);
    });

    it('h:mm の2要素表記でも先頭 "-" は符号として扱い負の整数秒にする', async () => {
      const gateway = createGateway(
        createMockReader([
          HEADER_ROW,
          dataRow({
            title: 'TwoPartNegative',
            category: 'Any%',
            runner: 'R1',
            est: '0:30:00',
            prep: '-0:10',
          }),
        ]),
        TEST_NO_RETRY,
      );

      const result = await gateway.fetchMaster();

      expect(result.success).toBe(true);
      if (!result.success) return;
      const game = result.data.games[0]?.toSnapshot();
      expect(game?.defaultPrepSeconds).toBe(-10 * 60);
    });

    it('複数走者(", "区切り)を runner 複数名に分解できる', async () => {
      const gateway = createGateway(
        createMockReader([
          HEADER_ROW,
          dataRow({
            title: 'Hogs of War',
            category: 'Showcase Partita Competitiva',
            runner: 'DUMMY.exe, DummyName',
            est: '1:11:00',
            prep: '0:15:46',
            console: 'PlayStation',
          }),
        ]),
        TEST_NO_RETRY,
      );

      const result = await gateway.fetchMaster();

      expect(result.success).toBe(true);
      if (!result.success) return;
      expect(
        nameAndRole(result.data.games[0]?.toSnapshot().performers ?? []),
      ).toEqual([
        { displayName: 'DUMMY.exe', role: 'runner' },
        { displayName: 'DummyName', role: 'runner' },
      ]);
    });

    it('解説者列を commentator として走者の後に並べる', async () => {
      const gateway = createGateway(
        createMockReader([
          HEADER_ROW,
          dataRow({
            title: 'Here Comes Niko!',
            category: 'Any%',
            runner: 'dummyb',
            commentator: 'だみこめ',
            est: '0:26:00',
            prep: '0:16:32',
            console: 'PC',
          }),
        ]),
        TEST_NO_RETRY,
      );

      const result = await gateway.fetchMaster();

      expect(result.success).toBe(true);
      if (!result.success) return;
      expect(
        nameAndRole(result.data.games[0]?.toSnapshot().performers ?? []),
      ).toEqual([
        { displayName: 'dummyb', role: 'runner' },
        { displayName: 'だみこめ', role: 'commentator' },
      ]);
    });

    it('負の準備時間(-0:26:21)を負の整数秒として保持する', async () => {
      const gateway = createGateway(
        createMockReader([
          HEADER_ROW,
          dataRow({
            title: 'ジェットセットラジオ',
            category: 'Cutscene%',
            runner: 'Dummy_ExampleAB',
            est: '1:10:00',
            prep: '-0:26:21',
            console: 'PC',
          }),
        ]),
        TEST_NO_RETRY,
      );

      const result = await gateway.fetchMaster();

      expect(result.success).toBe(true);
      if (!result.success) return;
      const game = result.data.games[0]?.toSnapshot();
      expect(game?.estimateSeconds).toBe(1 * 3600 + 10 * 60);
      expect(game?.defaultPrepSeconds).toBe(-(26 * 60 + 21));
    });

    it('走者とカテゴリが共に空の非ゲーム行(Event introduction)は除外し、スキップ情報にも載せない', async () => {
      const gateway = createGateway(
        createMockReader([
          HEADER_ROW,
          dataRow({
            title: 'Event introduction',
            est: '0:00:00',
            prep: '0:17:56',
          }),
          dataRow({
            title: 'Sifu',
            category: 'NG+',
            runner: 'DummyA',
            est: '0:25:00',
            prep: '0:09:01',
            console: 'PC',
          }),
        ]),
        TEST_NO_RETRY,
      );

      const result = await gateway.fetchMaster();

      expect(result.success).toBe(true);
      if (!result.success) return;
      expect(result.data.games).toHaveLength(1);
      expect(result.data.games[0]?.toSnapshot().title).toBe('Sifu');
      // 非ゲーム行は意図的除外でありエラーではないため skipped には現れない。
      expect(result.data.skipped).toEqual([]);
    });

    it('解説者だけ在り走者・カテゴリが空の行は取り込まず、走者不在として警告に載せる', async () => {
      const gateway = createGateway(
        createMockReader([
          HEADER_ROW,
          // 解説のみ(解説者在り・走者空・カテゴリ空)。取り込まないが silent drop せず可視化する。
          dataRow({
            title: 'CommentaryOnly',
            commentator: 'narrator',
            est: '0:30:00',
            prep: '0:05:00',
          }),
          dataRow({
            title: 'Sifu',
            category: 'NG+',
            runner: 'DummyA',
            est: '0:25:00',
            prep: '0:09:01',
            console: 'PC',
          }),
        ]),
        TEST_NO_RETRY,
      );

      const result = await gateway.fetchMaster();

      expect(result.success).toBe(true);
      if (!result.success) return;
      // 取り込まない挙動は維持(games には現れない)。
      expect(result.data.games.map((g) => g.toSnapshot().title)).toEqual([
        'Sifu',
      ]);
      // 走者不在は無警告 drop せずスキップ理由付きで可視化する(行番号・タイトル・理由)。
      const warn = result.data.skipped.find((s) => s.title === 'CommentaryOnly');
      expect(warn).toBeDefined();
      expect(warn?.rowNumber).toBe(2);
      expect(warn?.reason).toContain('走者がいない');
    });

    it('異常行(走者0/予定時間0)はスキップし、正常行のみ収集してスキップ情報を返す', async () => {
      const gateway = createGateway(
        createMockReader([
          HEADER_ROW,
          // 走者0(解説のみ)の実ゲーム行 → 走者1人以上の不変条件違反でスキップ。
          dataRow({
            title: 'Gloomhaven',
            category: 'Co-op',
            commentator: 'narrator',
            est: '1:00:00',
            prep: '0:05:00',
            console: 'PC',
          }),
          // 予定時間0 の行 → 予定時間が正の不変条件違反でスキップ。
          dataRow({
            title: 'ZeroEst',
            category: 'Any%',
            runner: 'R',
            est: '0:00:00',
            prep: '0:00:00',
          }),
          // 正常行。
          dataRow({
            title: 'Sifu',
            category: 'NG+',
            runner: 'DummyA',
            est: '0:25:00',
            prep: '0:09:01',
            console: 'PC',
          }),
        ]),
        TEST_NO_RETRY,
      );

      const result = await gateway.fetchMaster();

      expect(result.success).toBe(true);
      if (!result.success) return;
      // 正常行のみ収集(1行の不備で全体 abort しない)。
      expect(result.data.games).toHaveLength(1);
      expect(result.data.games[0]?.toSnapshot().title).toBe('Sifu');
      // スキップは silent にせず行番号・タイトル・理由を返す。
      expect(result.data.skipped).toHaveLength(2);
      const titles = result.data.skipped.map((s) => s.title);
      expect(titles).toContain('Gloomhaven');
      expect(titles).toContain('ZeroEst');
      const gloom = result.data.skipped.find((s) => s.title === 'Gloomhaven');
      expect(gloom?.reason).toContain('走者');
      expect(gloom?.rowNumber).toBeGreaterThan(0);
    });

    it('時間形式が不正な行はスキップし理由を返す', async () => {
      const gateway = createGateway(
        createMockReader([
          HEADER_ROW,
          dataRow({
            title: 'BadTime',
            category: 'Any%',
            runner: 'R',
            est: 'あいう',
            prep: '0:00:00',
          }),
          dataRow({
            title: 'Sifu',
            category: 'NG+',
            runner: 'DummyA',
            est: '0:25:00',
            prep: '0:09:01',
            console: 'PC',
          }),
        ]),
        TEST_NO_RETRY,
      );

      const result = await gateway.fetchMaster();

      expect(result.success).toBe(true);
      if (!result.success) return;
      expect(result.data.games).toHaveLength(1);
      expect(result.data.skipped).toHaveLength(1);
      expect(result.data.skipped[0]?.title).toBe('BadTime');
      expect(result.data.skipped[0]?.reason).toContain('予定時間');
    });

    it('分・秒が 60 以上の時間はスキップし、時間部(先頭要素)の 24h 超は許容して取り込む', async () => {
      const gateway = createGateway(
        createMockReader([
          HEADER_ROW,
          // h:mm(2要素)で分が 60 以上 → 繰り上がり未整形として拒否。
          dataRow({
            title: 'TwoPartMinuteOverflow',
            category: 'Any%',
            runner: 'R1',
            est: '1:99',
            prep: '0:05:00',
          }),
          // hh:mm:ss で秒が 60 以上 → 拒否。
          dataRow({
            title: 'SecondOverflowHMS',
            category: 'Any%',
            runner: 'R2',
            est: '0:00:60',
            prep: '0:05:00',
          }),
          // hh:mm:ss で分が 60 以上 → 拒否。
          dataRow({
            title: 'MinuteOverflow',
            category: 'Any%',
            runner: 'R3',
            est: '0:60:00',
            prep: '0:05:00',
          }),
          // 時間部(先頭要素)は 0-59 に制限しない。24h 超の長時間 EST を許容する。
          dataRow({
            title: 'LongEst',
            category: 'Any%',
            runner: 'R4',
            est: '30:00:00',
            prep: '0:05:00',
          }),
        ]),
        TEST_NO_RETRY,
      );

      const result = await gateway.fetchMaster();

      expect(result.success).toBe(true);
      if (!result.success) return;
      const skippedTitles = result.data.skipped.map((s) => s.title);
      expect(skippedTitles).toContain('TwoPartMinuteOverflow');
      expect(skippedTitles).toContain('SecondOverflowHMS');
      expect(skippedTitles).toContain('MinuteOverflow');
      // 時間部 30 は許容 → LongEst のみ取り込まれる。
      const gameTitles = result.data.games.map((g) => g.toSnapshot().title);
      expect(gameTitles).toEqual(['LongEst']);
      const longEst = result.data.games.find(
        (g) => g.toSnapshot().title === 'LongEst',
      );
      expect(longEst?.toSnapshot().estimateSeconds).toBe(30 * 3600);
    });

    it('カテゴリ/機種が空のときは該当キーを省略する', async () => {
      const gateway = createGateway(
        createMockReader([
          HEADER_ROW,
          dataRow({
            title: 'PreShow',
            runner: 'dummyccc, DummyPlayerAbcde',
            est: '0:30:00',
            prep: '0:00:00',
          }),
        ]),
        TEST_NO_RETRY,
      );

      const result = await gateway.fetchMaster();

      expect(result.success).toBe(true);
      if (!result.success) return;
      const game = result.data.games[0]?.toSnapshot();
      expect(game?.category).toBeUndefined();
      expect(game?.platform).toBeUndefined();
      expect(game?.performers).toHaveLength(2);
    });

    it('同一タイトル/カテゴリには同一の安定 GameId を生成する', async () => {
      const row = dataRow({
        title: 'Sifu',
        category: 'NG+',
        runner: 'DummyA',
        est: '0:25:00',
        prep: '0:09:01',
        console: 'PC',
      });
      const first = await createGateway(
        createMockReader([HEADER_ROW, row]),
        TEST_NO_RETRY,
      ).fetchMaster();
      const second = await createGateway(
        createMockReader([HEADER_ROW, row]),
        TEST_NO_RETRY,
      ).fetchMaster();

      expect(first.success && second.success).toBe(true);
      if (!first.success || !second.success) return;
      const firstId = first.data.games[0]?.toSnapshot().id;
      const secondId = second.data.games[0]?.toSnapshot().id;
      expect(firstId).toBe(secondId);
      expect(firstId).not.toBe('');
    });

    it('同一ゲーム内の走者には集約内一意な PerformerId を安定生成する', async () => {
      const rows = [
          HEADER_ROW,
          dataRow({
            title: 'Hogs of War',
            category: 'Showcase',
            runner: 'DUMMY.exe, DummyName',
            commentator: 'だみこめ',
            est: '1:11:00',
            prep: '0:15:46',
            console: 'PlayStation',
          }),
      ];
      const gateway = createGateway(createMockReader(rows), TEST_NO_RETRY);

      const result = await gateway.fetchMaster();

      expect(result.success).toBe(true);
      if (!result.success) return;
      const ids = (result.data.games[0]?.toSnapshot().performers ?? []).map(
        (p) => p.id,
      );
      expect(ids).toHaveLength(3);
      expect(new Set(ids).size).toBe(3);
      expect(ids.every((id) => id !== '')).toBe(true);
      const reimported = await createGateway(createMockReader(rows), TEST_NO_RETRY).fetchMaster();
      expect(reimported.success).toBe(true);
      if (!reimported.success) return;
      const identity = (games: typeof result.data.games): readonly {
        readonly id: string; readonly displayName: string; readonly role: string;
      }[] | undefined =>
        games[0]?.toSnapshot().performers.map(({ id, displayName, role }) => ({ id, displayName, role }));
      expect(identity(reimported.data.games)).toEqual(identity(result.data.games));
    });

    it('空シート(行なし)は接続確認として空の収集結果を返す', async () => {
      const gateway = createGateway(createMockReader([]), TEST_NO_RETRY);

      const result = await gateway.fetchMaster();

      expect(result.success).toBe(true);
      if (!result.success) return;
      expect(result.data.games).toEqual([]);
      expect(result.data.skipped).toEqual([]);
    });

    it('ヘッダ行が見つからない非空シートは取込自体の失敗として VALIDATION エラーを返す', async () => {
      const gateway = createGateway(
        createMockReader([['まったく関係ない', '行']]),
        TEST_NO_RETRY,
      );

      const result = await gateway.fetchMaster();

      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error.code).toBe('VALIDATION');
    });

    it('読取が例外を投げた場合は EXTERNAL エラーを返す', async () => {
      const gateway = createGateway(createThrowingReader('boom'), TEST_NO_RETRY);

      const result = await gateway.fetchMaster();

      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error.code).toBe('EXTERNAL');
    });

    describe('種別 / 時間(JST) 列', () => {
      it('「種別」列が欠落したヘッダはヘッダ不正として VALIDATION エラー (fail-fast)', async () => {
        // '種別' は MUST 列。欠落は import 全体を停止し、Replicant 状態を保護する(行レベルではなく取込レベルの失敗)。
        const headerWithoutKind = HEADER_ROW.filter((c) => c !== '種別');
        const gateway = createGateway(
          createMockReader([
            headerWithoutKind,
            // データ行は値の有無に関わらず先頭ヘッダ判定で reject されるため省略しても結果は同じ。
          ]),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(false);
        if (result.success) return;
        expect(result.error.code).toBe('VALIDATION');
        expect(result.error.message).toContain('kind');
      });

      it('「種別」列が「バックアップ」の行は当該 game.id を backupGameIds に含める', async () => {
        const gateway = createGateway(
          createMockReader([
            HEADER_ROW,
            dataRow({
              title: 'BackupGame',
              category: 'Any%',
              runner: 'R',
              est: '0:20:00',
              prep: '0:01:00',
              console: 'PC',
              kind: 'バックアップ',
            }),
          ]),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        const firstGameId = result.data.games[0]?.id;
        expect(firstGameId).toBeDefined();
        expect(result.data.backupGameIds).toEqual([firstGameId]);
      });

      it('「種別」列が空・「schedule」表記の game は backupGameIds に含めない', async () => {
        const gateway = createGateway(
          createMockReader([
            HEADER_ROW,
            dataRow({
              title: 'EmptyKind',
              category: 'Any%',
              runner: 'R',
              est: '0:20:00',
              prep: '0:01:00',
              console: 'PC',
            }),
            dataRow({
              title: 'ScheduleKind',
              category: 'Any%',
              runner: 'R2',
              est: '0:20:00',
              prep: '0:01:00',
              console: 'PC',
              kind: 'schedule',
            }),
          ]),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.data.backupGameIds).toEqual([]);
      });

      it('「時間(JST)」セルが ISO 8601 として解析できれば scheduledTimings に含める', async () => {
        const gateway = createGateway(
          createMockReader([
            HEADER_ROW,
            dataRow({
              title: 'TimedGame',
              time: '2026-06-23T13:00:00+09:00',
              category: 'Any%',
              runner: 'R',
              est: '0:20:00',
              prep: '0:01:00',
            }),
          ]),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.data.scheduledTimings).toHaveLength(1);
        // toISOString は UTC 形式で出力するため JST+09:00 → UTC 04:00 に正規化される。
        expect(result.data.scheduledTimings[0]?.scheduledTime).toBe(
          '2026-06-23T04:00:00.000Z',
        );
        expect(result.data.scheduledTimings[0]?.gameId).toBe(
          result.data.games[0]?.id,
        );
      });

      it('「時間(JST)」セルが空または解析不能な行は scheduledTimings に含めない(取込は継続)', async () => {
        const gateway = createGateway(
          createMockReader([
            HEADER_ROW,
            dataRow({
              title: 'NoTime',
              category: 'Any%',
              runner: 'R',
              est: '0:20:00',
              prep: '0:01:00',
            }),
            dataRow({
              title: 'BadTime',
              time: 'これは日付ではない',
              category: 'Any%',
              runner: 'R2',
              est: '0:20:00',
              prep: '0:01:00',
            }),
          ]),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.data.games).toHaveLength(2);
        expect(result.data.scheduledTimings).toEqual([]);
      });

      // 「時間(JST)」セルを指定 TZ 下で取込ませ、解釈された予定時刻を返す(未解釈は undefined)。
      // 本番 container は UTC 稼働のため既定を 'UTC' とし、実行環境に依らない解釈をロックインする。
      const scheduledTimeOf = async (
        time: string,
        timeZone = 'UTC',
      ): Promise<string | undefined> => {
        vi.stubEnv('TZ', timeZone);
        const gateway = createGateway(
          createMockReader([
            HEADER_ROW,
            dataRow({
              title: 'TimedGame',
              time,
              category: 'Any%',
              runner: 'R',
              est: '0:20:00',
              prep: '0:01:00',
            }),
          ]),
          TEST_NO_RETRY,
        );
        const result = await gateway.fetchMaster();
        vi.unstubAllEnvs();
        return result.success
          ? result.data.scheduledTimings[0]?.scheduledTime
          : undefined;
      };

      it('「時間(JST)」のシート表示書式を実行環境の TZ に依らず JST(+09:00)として UTC ISO に正規化する', async () => {
        // JST 01:00 は UTC 前日 16:00。UTC ホストでも Asia/Tokyo ホストでも同一結果になること。
        expect(await scheduledTimeOf('2022/08/20 01:00', 'UTC')).toBe(
          '2022-08-19T16:00:00.000Z',
        );
        expect(await scheduledTimeOf('2022/08/20 01:00', 'Asia/Tokyo')).toBe(
          '2022-08-19T16:00:00.000Z',
        );
      });

      it('秒付きシート書式「2022/08/20 01:00:30」を JST として UTC ISO に正規化する', async () => {
        expect(await scheduledTimeOf('2022/08/20 01:00:30')).toBe(
          '2022-08-19T16:00:30.000Z',
        );
      });

      it('1桁の月日時「2022/8/5 1:00」を0埋めして JST として解釈する', async () => {
        expect(await scheduledTimeOf('2022/8/5 1:00')).toBe(
          '2022-08-04T16:00:00.000Z',
        );
      });

      it('存在しない日付「2022/02/31 01:00」は解釈せず undefined とする', async () => {
        expect(await scheduledTimeOf('2022/02/31 01:00')).toBeUndefined();
      });

      it('offset 無し ISO「2026-06-23T13:00:00」は曖昧な書式として解釈しない', async () => {
        expect(await scheduledTimeOf('2026-06-23T13:00:00')).toBeUndefined();
      });
    });

    describe('本番マスタの列順', () => {
      // 本番マスタは先頭の空列や補助列を持たず、10 列を次の順で並べる。列はヘッダ名で解決するため
      // 既存テストの列順(種別が末尾でない・補助列あり)と異なっても同じ結果になることを固定する。
      const PROD_HEADER_ROW: readonly string[] = [
        '時間(JST)',
        'ゲームタイトル',
        'カテゴリ',
        '走者',
        '解説者',
        '予定時間',
        '準備時間',
        '機種',
        'アスペクト比',
        '種別',
      ];

      it('10 列(時間/タイトル/カテゴリ/走者/解説者/予定時間/準備時間/機種/アスペクト比/種別)の順で全列を取り込める', async () => {
        const gateway = createGateway(
          createMockReader([
            PROD_HEADER_ROW,
            [
              '2026-09-20T12:00:00+09:00',
              '英雄伝説 空の軌跡FC',
              'Any%',
              '走者A, 走者B',
              '解説C',
              '1:30:00',
              '0:10:00',
              'PC',
              '4:3',
              'バックアップ',
            ],
          ]),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.data.skipped).toEqual([]);
        const game = result.data.games[0]?.toSnapshot();
        expect(game?.title).toBe('英雄伝説 空の軌跡FC');
        expect(game?.category).toBe('Any%');
        expect(game?.platform).toBe('PC');
        expect(game?.estimateSeconds).toBe(90 * 60);
        expect(game?.defaultPrepSeconds).toBe(10 * 60);
        expect(game?.aspectRatio).toBe('4:3');
        expect(nameAndRole(game?.performers ?? [])).toEqual([
          { displayName: '走者A', role: 'runner' },
          { displayName: '走者B', role: 'runner' },
          { displayName: '解説C', role: 'commentator' },
        ]);
        expect(result.data.backupGameIds).toEqual([game?.id]);
        expect(result.data.scheduledTimings).toEqual([
          { gameId: game?.id, scheduledTime: '2026-09-20T03:00:00.000Z' },
        ]);
      });
    });

    describe('アスペクト比 列', () => {
      it('「アスペクト比」が「4:3」の行は aspectRatio を 4:3 として取り込み警告を出さない', async () => {
        const gateway = createGateway(
          createMockReader([
            HEADER_ROW,
            dataRow({
              title: 'RetroGame',
              category: 'Any%',
              runner: 'R',
              est: '0:20:00',
              prep: '0:01:00',
              aspectRatio: '4:3',
            }),
          ]),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.data.games[0]?.toSnapshot().aspectRatio).toBe('4:3');
        expect(result.data.warnings).toEqual([]);
      });

      it('「アスペクト比」が空・列値なしの行は既定 16:9 で取り込み警告を出さない', async () => {
        const gateway = createGateway(
          createMockReader([
            HEADER_ROW,
            dataRow({
              title: 'DefaultAspect',
              category: 'Any%',
              runner: 'R',
              est: '0:20:00',
              prep: '0:01:00',
            }),
          ]),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.data.games[0]?.toSnapshot().aspectRatio).toBe('16:9');
        expect(result.data.warnings).toEqual([]);
      });

      it('「アスペクト比」が不正値(列挙外)の行は落とさず既定 16:9 で取り込み、警告に載せる', async () => {
        const gateway = createGateway(
          createMockReader([
            HEADER_ROW,
            dataRow({
              title: 'WideGame',
              category: 'Any%',
              runner: 'R',
              est: '0:20:00',
              prep: '0:01:00',
              aspectRatio: '3:2',
            }),
          ]),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        // 行は落とさず既定 16:9 で取り込む。
        expect(result.data.games).toHaveLength(1);
        expect(result.data.games[0]?.toSnapshot().aspectRatio).toBe('16:9');
        // 不正値は skipped ではなく warnings に rowNumber/title/理由(不正値含む)で載せる。
        expect(result.data.skipped).toEqual([]);
        expect(result.data.warnings).toHaveLength(1);
        expect(result.data.warnings[0]?.rowNumber).toBe(2);
        expect(result.data.warnings[0]?.title).toBe('WideGame');
        expect(result.data.warnings[0]?.reason).toContain('3:2');
        expect(result.data.warnings[0]?.reason).toContain('16:9');
      });

      it('「アスペクト比」が「21:9」の行は aspectRatio を 21:9 として取り込み警告を出さない', async () => {
        const gateway = createGateway(
          createMockReader([
            HEADER_ROW,
            dataRow({
              title: 'UltrawideGame',
              category: 'Any%',
              runner: 'R',
              est: '0:20:00',
              prep: '0:01:00',
              aspectRatio: '21:9',
            }),
          ]),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.data.games[0]?.toSnapshot().aspectRatio).toBe('21:9');
        expect(result.data.warnings).toEqual([]);
      });

      it('「アスペクト比」が「8:5」の行は aspectRatio を 8:5 として取り込み警告を出さない', async () => {
        const gateway = createGateway(
          createMockReader([
            HEADER_ROW,
            dataRow({
              title: 'RetroWideGame',
              category: 'Any%',
              runner: 'R',
              est: '0:20:00',
              prep: '0:01:00',
              aspectRatio: '8:5',
            }),
          ]),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.data.games[0]?.toSnapshot().aspectRatio).toBe('8:5');
        expect(result.data.warnings).toEqual([]);
      });
    });

    // 同一シート内に「ゲームタイトル+カテゴリ」が同じ行が複数あると同一 GameId が重複する。
    // GameCatalog の後勝ち semantics に合わせ最後の行を採用し、先行行は暗黙に握り潰さず
    // 行番号付きでスキップ情報に載せる(集計の過大計上と無通知を防ぐ)。
    describe('同一ゲーム(タイトル+カテゴリ)の重複行', () => {
      it('同一タイトル+カテゴリの行が複数あるときは後の行を採用し先行行をスキップ情報に載せる', async () => {
        const gateway = createGateway(
          createMockReader([
            HEADER_ROW,
            dataRow({
              title: 'Sifu',
              category: 'NG+',
              runner: '先行走者',
              est: '0:20:00',
              prep: '0:05:00',
              console: 'PC',
            }),
            dataRow({
              title: 'Sifu',
              category: 'NG+',
              runner: '後続走者',
              est: '0:25:00',
              prep: '0:09:01',
              console: 'PC',
            }),
          ]),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        // 後勝ち: 採用は最後の行の内容(est・走者ともに後の行の値)。
        expect(result.data.games).toHaveLength(1);
        const game = result.data.games[0]?.toSnapshot();
        expect(game?.estimateSeconds).toBe(25 * 60);
        expect(nameAndRole(game?.performers ?? [])).toEqual([
          { displayName: '後続走者', role: 'runner' },
        ]);
        // 先行行(シート行番号 2)は暗黙の後勝ちにせず理由付きでスキップ情報に載せる。
        expect(result.data.skipped).toHaveLength(1);
        expect(result.data.skipped[0]?.rowNumber).toBe(2);
        expect(result.data.skipped[0]?.title).toBe('Sifu');
      });

      it('重複行のうち後の行がバックアップならバックアップIDは一意に1件になる', async () => {
        const gateway = createGateway(
          createMockReader([
            HEADER_ROW,
            dataRow({
              title: 'Sifu',
              category: 'NG+',
              runner: 'R',
              est: '0:20:00',
              prep: '0:05:00',
              console: 'PC',
            }),
            dataRow({
              title: 'Sifu',
              category: 'NG+',
              runner: 'R',
              est: '0:20:00',
              prep: '0:05:00',
              console: 'PC',
              kind: 'バックアップ',
            }),
          ]),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.data.games).toHaveLength(1);
        expect(result.data.backupGameIds).toEqual([result.data.games[0]?.id]);
      });

      it('重複行の両方に時刻があるとき予定時刻は採用行(後)の1件のみになる', async () => {
        const gateway = createGateway(
          createMockReader([
            HEADER_ROW,
            dataRow({
              title: 'Sifu',
              category: 'NG+',
              runner: 'R',
              time: '2026-06-23T13:00:00+09:00',
              est: '0:20:00',
              prep: '0:05:00',
              console: 'PC',
            }),
            dataRow({
              title: 'Sifu',
              category: 'NG+',
              runner: 'R',
              time: '2026-06-23T15:00:00+09:00',
              est: '0:20:00',
              prep: '0:05:00',
              console: 'PC',
            }),
          ]),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.data.games).toHaveLength(1);
        expect(result.data.scheduledTimings).toHaveLength(1);
        // 15:00 JST(+09:00) = 06:00 UTC。採用行(後)の時刻のみ。
        expect(result.data.scheduledTimings[0]?.scheduledTime).toBe(
          '2026-06-23T06:00:00.000Z',
        );
        expect(result.data.scheduledTimings[0]?.gameId).toBe(
          result.data.games[0]?.id,
        );
      });

      it('タイトルが同一でもカテゴリが異なる行は別ゲームとして両方取り込む', async () => {
        const gateway = createGateway(
          createMockReader([
            HEADER_ROW,
            dataRow({
              title: 'Sifu',
              category: 'Any%',
              runner: 'R',
              est: '0:20:00',
              prep: '0:05:00',
              console: 'PC',
            }),
            dataRow({
              title: 'Sifu',
              category: 'NG+',
              runner: 'R',
              est: '0:25:00',
              prep: '0:09:01',
              console: 'PC',
            }),
          ]),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        // カテゴリが違えば別 GameId のため重複ではない。
        expect(result.data.games).toHaveLength(2);
        expect(result.data.skipped).toEqual([]);
        const categories = result.data.games.map((g) => g.toSnapshot().category);
        expect(categories).toContain('Any%');
        expect(categories).toContain('NG+');
      });
    });

    // performer tab(A=名前 / B=X / C=配信先)由来の SNS 情報注入。
    // 走者/解説の表示名が performer tab の名前に一致したときのみ X / 配信先を注入する。
    describe('performer tab による SNS 情報注入', () => {
      // performer tab 行ビルダ(A=名前 / B=X / C=配信先)。
      const performerRow = (cells: {
        readonly name: string;
        readonly x?: string;
        readonly streamingChannel?: string;
      }): readonly string[] => [
        cells.name,
        cells.x ?? '',
        cells.streamingChannel ?? '',
      ];

      it('走者名が performer tab に一致すれば X と配信先を注入する', async () => {
        const gateway = createGateway(
          createMockReader(
            [
              HEADER_ROW,
              dataRow({
                title: 'Sifu',
                category: 'NG+',
                runner: 'DummyA',
                est: '0:25:00',
                prep: '0:09:01',
                console: 'PC',
              }),
            ],
            [
              performerRow({
                name: 'DummyA',
                x: '@dummy_a',
                streamingChannel: 'twitch.tv/dummyx',
              }),
            ],
          ),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        const performer = result.data.games[0]?.toSnapshot().performers[0];
        expect(performer?.displayName).toBe('DummyA');
        expect(performer?.x).toBe('@dummy_a');
        expect(performer?.streamingChannel).toBe('twitch.tv/dummyx');
      });

      it('解説者名が performer tab に一致すれば SNS を注入する(空セルはキー省略)', async () => {
        const gateway = createGateway(
          createMockReader(
            [
              HEADER_ROW,
              dataRow({
                title: 'Here Comes Niko!',
                category: 'Any%',
                runner: 'dummyb',
                commentator: 'だみこめ',
                est: '0:26:00',
                prep: '0:16:32',
                console: 'PC',
              }),
            ],
            [performerRow({ name: 'だみこめ', x: '@dummy_ja' })],
          ),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        const performers = result.data.games[0]?.toSnapshot().performers ?? [];
        const commentator = performers.find((p) => p.role === 'commentator');
        expect(commentator?.displayName).toBe('だみこめ');
        expect(commentator?.x).toBe('@dummy_ja');
        // 配信先は performer tab で空のためキー自体を持たない。
        expect(commentator?.streamingChannel).toBeUndefined();
      });

      it('performer tab に名前が無い走者は X / 配信先を持たない(現状動作を維持)', async () => {
        const gateway = createGateway(
          createMockReader(
            [
              HEADER_ROW,
              dataRow({
                title: 'Sifu',
                category: 'NG+',
                runner: 'DummyA',
                est: '0:25:00',
                prep: '0:09:01',
                console: 'PC',
              }),
            ],
            [performerRow({ name: '別人', x: '@someone' })],
          ),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        const performer = result.data.games[0]?.toSnapshot().performers[0];
        expect(performer?.displayName).toBe('DummyA');
        expect(performer?.x).toBeUndefined();
        expect(performer?.streamingChannel).toBeUndefined();
      });

      it('performer tab が空でも取込は継続し SNS なしで Game を生成する', async () => {
        const gateway = createGateway(
          createMockReader([
            HEADER_ROW,
            dataRow({
              title: 'Sifu',
              category: 'NG+',
              runner: 'DummyA',
              est: '0:25:00',
              prep: '0:09:01',
              console: 'PC',
            }),
          ]),
          TEST_NO_RETRY,
        );

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        if (!result.success) return;
        const performer = result.data.games[0]?.toSnapshot().performers[0];
        expect(performer?.x).toBeUndefined();
        expect(performer?.streamingChannel).toBeUndefined();
      });
    });

    // 以下は接続断リトライ (LiveMirror と対称・障害遮断) の検証。
    // retry は呼出必須のため、リトライ挙動の検証は明示 RETRY を渡す。sleep は待たない実装を注入する。
    describe('読取リトライ', () => {
      const RETRY: RetryConfig = { errorReporter: NOOP_ERROR_REPORTER, maxAttempts: 3, baseDelayMs: 100 };

      // 待機しない sleep モック(呼出遅延のみ記録する)。
      const createSleepMock = (): ReturnType<
        typeof vi.fn<(ms: number) => Promise<void>>
      > => {
        const sleep = vi.fn<(ms: number) => Promise<void>>();
        sleep.mockResolvedValue(undefined);
        return sleep;
      };

      it('読取成功時はリトライせず sleep を呼ばない', async () => {
        const reader = vi.fn<SheetValuesReader>();
        reader.mockResolvedValue({ master: [HEADER_ROW], performer: [] });
        const sleep = createSleepMock();
        const gateway = createGateway(reader, RETRY, sleep);

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        expect(reader.mock.calls).toHaveLength(1);
        expect(sleep.mock.calls).toHaveLength(0);
      });

      it('一時失敗後に成功すれば指数バックオフでリトライして Result.ok を返す', async () => {
        const reader = vi.fn<SheetValuesReader>();
        reader
          .mockRejectedValueOnce(new Error('一時失敗1'))
          .mockRejectedValueOnce(new Error('一時失敗2'))
          .mockResolvedValue({ master: [HEADER_ROW], performer: [] });
        const sleep = createSleepMock();
        const gateway = createGateway(reader, RETRY, sleep);

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(true);
        expect(reader.mock.calls).toHaveLength(3);
        // baseDelayMs * 2^(attempt-1) = 100, 200
        expect(sleep.mock.calls.map((call) => call[0])).toEqual([100, 200]);
      });

      it('全試行失敗時は throw せず Result.error(EXTERNAL)を返し cause に元 error を持つ', async () => {
        const reader = vi.fn<SheetValuesReader>();
        const networkError = new Error('恒常的接続断');
        reader.mockRejectedValue(networkError);
        const sleep = createSleepMock();
        const gateway = createGateway(reader, RETRY, sleep);

        const result = await gateway.fetchMaster();

        expect(result.success).toBe(false);
        if (result.success) return;
        expect(result.error.code).toBe('EXTERNAL');
        // 接続断の診断のため cause に元 error を保持(ハンドラ通知用)。
        expect(result.error.cause).toBe(networkError);
        expect(reader.mock.calls).toHaveLength(3);
        expect(sleep.mock.calls).toHaveLength(2);
      });
    });
  });
});
