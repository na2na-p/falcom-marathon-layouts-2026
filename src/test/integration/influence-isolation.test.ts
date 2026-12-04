// 影響遮断・キャッシュ継続結合テスト。
// 結合範囲は gateway (Sheets read/write) → repository → UseCase → handler → Replicant の
// 全縦串で、モック化は Sheets API 境界(SheetValuesReader / SheetWriter)のみに絞る。
// 検証観点:
//  (1) Sheets 取込失敗 → Replicant 直近キャッシュ維持 + ack=Result.error(通知の代替)
//  (2) 一時失敗→成功で指数バックオフリトライ → 復旧後再試行(自己復旧)
//  (3) ライブ書出し失敗 → ベストエフォート(ハンドラ ack=Result.ok・mirrored=false)で表示非影響
//  (4) Replicant 未初期化 → repository が空 Aggregate を返し handler は例外を投げず継続(初回プレースホルダ)
//
// dashboard 通知用の専用 message が無いため、Result.error の ack 返却を
// 通知の代替として観測する。

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LiveSchedulePublisher } from '@/application/live-schedule-publisher';
import { masterImportMessage } from '@/application/master-catalog-import-contract';
import type { MasterCatalogSource } from '@/application/master-catalog-source';
import { scheduleGoToMessage, scheduleOverridePlanMessage } from '@/application/schedule-operation-contract';
import {
  createAckMock,
  readAckResult
} from '@/bundle/extension/test-helpers';
import type { registerHandlers,
  WireServerAPILike } from '@/bundle/extension/wire';
import { Game } from '@/domain/game/game';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import { GameCatalog } from '@/domain/game/game-catalog';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import { isErr, isOk } from '@/domain/shared/result';
import { delayWithAbort } from '@/infrastructure/abortable-delay';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { createLiveMirrorGateway } from '@/infrastructure/live-mirror/google-sheets-live-mirror-gateway';
import type {
  RetryConfig as LiveRetryConfig,
  SheetMatrix as LiveSheetMatrix,
  SheetWriter,
} from '@/infrastructure/live-mirror/live-mirror-gateway';
import { createMasterCatalogGateway } from '@/infrastructure/master-catalog/google-sheets-master-catalog-gateway';
import type {
  RetryConfig as MasterRetryConfig,
  SheetMatrix as MasterSheetMatrix,
  MasterSheets,
  SheetValuesReader,
} from '@/infrastructure/master-catalog/master-catalog-gateway';
import { NOOP_APP_METRICS } from '@/infrastructure/metrics/app-metrics';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';
import { buildWiringFromEnv } from '@/test/helpers/extension-subsystem-wiring-mocks';
import type { NamedReplicantDeclaration } from '@/test/named-replicant-store';
import { createNamedReplicantCells, createNamedReplicantDeclaration } from '@/test/named-replicant-store';

vi.mock('@/infrastructure/abortable-delay', { spy: true });
afterEach(() => { vi.mocked(delayWithAbort).mockRestore(); });

type HandlerEntry =
  Parameters<typeof registerHandlers>[1]['handlers'][number];

// ── Mock NodeCG ServerAPI ────────────────────────────────────────────

// テスト境界: wire 経由で宣言された各 Replicant を name で取得して .value を直接操作できるよう
// 名前 → 同一 instance を返す in-memory store を持つ。配信側 (graphics) は本テストの対象外で、
// extension の継続性検証に絞るため購読 (on/off) は実装しない。
type MockNodeCG = {
  readonly api: WireServerAPILike;
  readonly getReplicant: NamedReplicantDeclaration['read'];
};

const createMockNodeCG = (): MockNodeCG => {
  const declaration = createNamedReplicantDeclaration(createNamedReplicantCells({}));

  const api: WireServerAPILike = {
    Replicant: declaration.declare,
    listenFor: () => {
      // 本結合テストは buildWiringFromEnv の戻り値の handler を直接呼ぶため listenFor 登録は不要。
    },
    log: {
      info: vi.fn(),
      warn: vi.fn(),
    },
  };

  return {
    api,
    getReplicant: declaration.read,
  };
};

// ── Replicant 書込ヘルパ ─────────────────────────────────────────────

// テスト境界: ReplicantValueStore.value は NodeCG SDK の書込口で本質的に mutable。本 helper を介して
// 単一箇所に eslint-disable を集約し、テストコード本文では再代入を露出させない。
const setReplicantValue = <T>(rep: ReplicantValueStore<T>, value: T): void => {
  // eslint-disable-next-line functional/immutable-data -- テスト境界: ReplicantValueStore.value は NodeCG API の書込口
  rep.value = value;
};

// ── マスタ Sheet 行列(取込用)の最小ビルダ ──────────────────────────

// 実マスタtab(google-sheets-master-catalog-gateway.test.ts と同型)に合わせたヘッダ。
// '種別' は parse-master-rows の REQUIRED_COLUMN_KEYS なのでヘッダ末尾に含める。
const MASTER_HEADER: readonly string[] = [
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
];

const masterDataRow = (cells: {
  readonly title: string;
  readonly category: string;
  readonly runner: string;
  readonly est: string;
  readonly prep: string;
  readonly console: string;
}): readonly string[] => [
  '',
  '',
  '',
  '',
  cells.title,
  cells.category,
  cells.runner,
  '',
  '',
  cells.est,
  cells.prep,
  cells.console,
  '',
  '',
];

// マスタtab から取込可能な最小 SheetMatrix(1 行・正常)。
const sampleMasterMatrix = (): MasterSheetMatrix => [
  MASTER_HEADER,
  masterDataRow({
    title: 'Sample Game',
    category: 'Any%',
    runner: 'RunnerA',
    est: '0:25:00',
    prep: '0:05:00',
    console: 'PC',
  }),
];

// reader の戻り値。本結合テストは SNS 注入を対象にしないため performer tab は空で固定する。
const sampleMasterSheets = (): MasterSheets => ({
  master: sampleMasterMatrix(),
  performer: [],
});

// ── 事前充填用 Aggregate / DTO ヘルパ ────────────────────────────

// 直近キャッシュ用に Replicant へ事前充填する GameCatalogDTO を1件ぶん組み立てる。
// gateway の出力と独立した「既存キャッシュ」を表現するため Game.create で生成する。
const buildExistingCatalogDTO = (): GameCatalogDTO => {
  const created = Game.create({
    id: 'g-existing',
    title: '既存ゲーム',
    estimateSeconds: 15 * 60,
    defaultPrepSeconds: 60,
    performers: [
      { id: 'g-existing-p1', displayName: '既存走者', role: 'runner' },
    ],
  });
  if (!isOk(created)) throw new Error('テスト前提崩れ: Game.create');
  const catalog = GameCatalog.create([created.data]);
  if (!isOk(catalog)) throw new Error('テスト前提崩れ: GameCatalog.create');
  return catalog.data.toSnapshot();
};

// 進行集約の事前充填 DTO。schedule overridePlan の対象として gameId='g1' (current) を持つ。
// at-rest 不変条件 [entries > 0 ⇒ current 1 件] を満たすため status=current で登録する
// (override 操作自体は status 非依存)。
const buildExistingScheduleDTO = (): LiveScheduleDTO => {
  const schedule = LiveSchedule.create({
    entries: [
      {
        gameId: 'g1',
        status: 'current',
        scheduledStartTime: '2026-06-21T12:00:00+09:00',
        prepTimeSeconds: 300,
      },
    ],
  });
  if (!isOk(schedule)) throw new Error('テスト前提崩れ: LiveSchedule.create');
  return schedule.data.toSnapshot();
};

// ── handler 取得 ヘルパ ──────────────────────────────────────────

const findHandler = (
  handlers: readonly HandlerEntry[],
  name: string,
): HandlerEntry['handler'] => {
  const entry = handlers.find((h) => h.name === name);
  if (entry === undefined) throw new Error(`unreachable: handler ${name} not wired`);
  return entry.handler;
};

const NOW_ISO = '2026-06-21T13:00:00.000Z';

// 待たない sleep モック(指数バックオフを検証するため引数のみ記録)。
const createNoWaitSleep = (): ReturnType<
  typeof vi.fn<(ms: number) => Promise<void>>
> => {
  const sleep = vi.fn<(ms: number) => Promise<void>>();
  sleep.mockResolvedValue(undefined);
  return sleep;
};

// LiveMirror 用: 常時 ok を返す writer(scenario A/B/D で mirror 起動を妨げないため)。
const createOkLiveWriter = (): SheetWriter => () => Promise.resolve();

// 結合テスト共通のリトライ無し設定 (1 試行で失敗を確定させ自己復旧をテストしないシナリオで使う)。
const TEST_NO_MASTER_RETRY: MasterRetryConfig = { errorReporter: NOOP_ERROR_REPORTER, maxAttempts: 1, baseDelayMs: 0 };
const TEST_NO_LIVE_RETRY: LiveRetryConfig = { errorReporter: NOOP_ERROR_REPORTER, maxAttempts: 1, baseDelayMs: 0 };

// MirroringLiveScheduleRepository decorator は save 成功後に mirror を直列化して非同期発火する
// (in-flight 中の save は最新へ合体)。本シナリオは 2 回 save するが合体対象の中間が無いため 2 本走る。
// integration テストの assertion 前に保留中の async タスク (gateway 再試行 + sleep) を flush する。
// 試行回数 (writer.mock.calls) を観測するには gateway の await Promise を複数回消化する必要がある。
const flushPendingMirror = async (): Promise<void> => {
  // microtask 段の消化を複数回行い、retry の await sleep までの間に貯まる task を解消する。
  await Promise.all(Array.from({ length: 10 }, () => Promise.resolve()));
};

// ── テスト本体 ───────────────────────────────────────────────────

describe('影響遮断・キャッシュ継続結合テスト', () => {
  describe('シナリオA: 取込失敗時の直近キャッシュ保持', () => {
    it('Sheets 取込が throw しても既存 GameCatalog Replicant は維持され ack=Result.error(EXTERNAL) を返す', async () => {
      const mock = createMockNodeCG();
      // ネット境界のみモック: reader は throw、retry=TEST_NO_MASTER_RETRY (1 試行) で即失敗させる。
      const failingReader: SheetValuesReader = () =>
        Promise.reject(new Error('ネット断'));
      const masterGateway: MasterCatalogSource = createMasterCatalogGateway(
        failingReader,
        TEST_NO_MASTER_RETRY,
      );
      const liveMirrorGateway: LiveSchedulePublisher = createLiveMirrorGateway(
        createOkLiveWriter(),
        TEST_NO_LIVE_RETRY,
      );

      const wired = buildWiringFromEnv(mock.api, {
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        masterGateway,
        liveMirrorGateway,
        now: () => NOW_ISO,
      });

      // 直近キャッシュを事前充填(取込失敗後もこの DTO が維持されることを検証する)。
      const existing = buildExistingCatalogDTO();
      const catalogRep = mock.getReplicant('gameCatalog');
      setReplicantValue(catalogRep, existing);

      const handler = findHandler(wired.handlers, masterImportMessage.name);
      const { ack, spy } = createAckMock();

      await handler({ mode: 'diff' }, ack);

      // (1) ack が Result.error(EXTERNAL) として返る(通知の代替)。
      const ackResult = readAckResult(spy);
      expect(isErr(ackResult)).toBe(true);
      if (!isErr(ackResult)) throw new Error('unreachable');
      expect(ackResult.error.code).toBe('EXTERNAL');

      // (2) Replicant の value は直近キャッシュのまま維持される(graphics 表示継続の根拠)。
      expect(catalogRep.value).toBe(existing);
      // (3) reconstruct も成功し graphics 経路から引き続き Aggregate として使える。
      const reloaded = GameCatalog.reconstruct(existing);
      expect(isOk(reloaded)).toBe(true);
    });
  });

  describe('シナリオB: 取込のリトライ → 復旧後再試行(自己復旧)', () => {
    it('一時失敗後に成功すれば指数バックオフでリトライし最終的に Replicant が更新される', async () => {
      const mock = createMockNodeCG();
      const reader = vi.fn<SheetValuesReader>();
      // 2 回失敗 → 3 回目で取込成功(復旧をシミュレート)。
      reader
        .mockRejectedValueOnce(new Error('一時失敗1'))
        .mockRejectedValueOnce(new Error('一時失敗2'))
        .mockResolvedValue(sampleMasterSheets());
      const sleep = createNoWaitSleep();
      vi.mocked(delayWithAbort).mockImplementation(sleep);
      const retry: MasterRetryConfig = { errorReporter: NOOP_ERROR_REPORTER, maxAttempts: 3, baseDelayMs: 100 };

      const masterGateway: MasterCatalogSource = createMasterCatalogGateway(
        reader,
        retry,
      );
      const wired = buildWiringFromEnv(mock.api, {
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        masterGateway,
        liveMirrorGateway: createLiveMirrorGateway(createOkLiveWriter(), TEST_NO_LIVE_RETRY),
        now: () => NOW_ISO,
      });

      const catalogRep = mock.getReplicant('gameCatalog');
      // Replicant 未初期化(初回ケース)から開始: 失敗が続けば空表示のままだが、復旧後は反映される。
      expect(catalogRep.value).toBeUndefined();

      const handler = findHandler(wired.handlers, masterImportMessage.name);
      const { ack, spy } = createAckMock();
      await handler({ mode: 'replace' }, ack);

      // (1) ack=Result.ok。
      const ackResult = readAckResult(spy);
      expect(isOk(ackResult)).toBe(true);
      if (!isOk(ackResult)) throw new Error('unreachable');
      expect(ackResult.data['importedCount']).toBe(1);

      // (2) reader は 3 回呼ばれ、sleep は 100/200 ms の指数バックオフで 2 回呼ばれる。
      expect(reader.mock.calls).toHaveLength(3);
      expect(sleep.mock.calls.map((c) => c[0])).toEqual([100, 200]);

      // (3) Replicant が更新され、graphics 表示用 DTO に取込済みデータが反映される。
      expect(catalogRep.value).toBeDefined();
      expect(catalogRep.value?.games).toHaveLength(1);
      expect(catalogRep.value?.games[0]?.title).toBe('Sample Game');
    });
  });

  describe('シナリオC: ライブ書出し失敗のベストエフォート', () => {
    it('Sheets 書出しが失敗してもハンドラ ack=Result.ok を返し LiveSchedule Replicant は最新で維持される', async () => {
      const mock = createMockNodeCG();
      // 書出しは常時失敗するが、ベストエフォートのため Replicant 更新と ack 成功は保証される。
      const writer = vi.fn<(rows: LiveSheetMatrix) => Promise<void>>();
      writer.mockRejectedValue(new Error('書出し断'));
      const sleep = createNoWaitSleep();
      vi.mocked(delayWithAbort).mockImplementation(sleep);
      const writeRetry: LiveRetryConfig = { errorReporter: NOOP_ERROR_REPORTER, maxAttempts: 2, baseDelayMs: 50 };

      const liveMirrorGateway: LiveSchedulePublisher = createLiveMirrorGateway(
        writer,
        writeRetry,
      );
      const masterGateway: MasterCatalogSource = createMasterCatalogGateway(
        () => Promise.resolve({ master: [MASTER_HEADER], performer: [] }),
        TEST_NO_MASTER_RETRY,
      );

      const wired = buildWiringFromEnv(mock.api, {
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        masterGateway,
        liveMirrorGateway,
        now: () => NOW_ISO,
      });

      // 編集対象を事前充填(ライブ書出しトリガを成立させるため LiveSchedule に g1 を置く)。
      const scheduleRep = mock.getReplicant('liveSchedule');
      setReplicantValue(scheduleRep, buildExistingScheduleDTO());

      const handler = findHandler(
        wired.handlers,
        scheduleOverridePlanMessage.name,
      );
      const { ack, spy } = createAckMock();
      await handler(
        {
          gameId: 'g1',
          scheduledStartTime: '2026-06-21T13:30:00+09:00',
        },
        ack,
      );

      // (1) ハンドラ自体は ack=Result.ok を返す(書出し失敗は表示と編集結果に影響させない)。
      const ackResult = readAckResult(spy);
      expect(isOk(ackResult)).toBe(true);
      if (!isOk(ackResult)) throw new Error('unreachable');
      // (2) Layer 2: mirror 連鎖は MirroringLiveScheduleRepository decorator の責務に閉じ、
      // save 成功時には必ず mirror を試行する (mirrored=true は「試行した」のセマンティクス)。
      // 実書出し成否はベストエフォートの onMirrorFailure で logger に流すため ack は影響を受けない。
      expect(ackResult.data['mirrored']).toBe(true);
      expect(ackResult.data['affectedGameId']).toBe('g1');

      // (3) LiveSchedule Replicant は編集結果で最新化される(SSOT は更新済み)。
      const latest = scheduleRep.value;
      expect(latest).toBeDefined();
      expect(latest?.entries[0]?.overrideScheduledTime).toBe(
        '2026-06-21T13:30:00+09:00',
      );

      // (4) Layer 2: decorator は save 1 回ごとに mirror を試行する。SCHEDULE_OVERRIDE_PLAN は
      // OverrideScheduledTimeUseCase の save と triggerRecalculate (Recalculate UseCase) の
      // save の計 2 回 save するため、writer は 2 mirror × maxAttempts(2) = 4 回試行される。
      // observation 前に保留中の fire-and-forget タスクを flush する。
      await flushPendingMirror();
      expect(writer.mock.calls).toHaveLength(4);
      // 各 mirror 試行で sleep が 1 回 (指数バックオフ起点) ずつ挟まる。
      expect(sleep.mock.calls.map((c) => c[0])).toEqual([50, 50]);
    });
  });

  describe('シナリオD: 初回プレースホルダ (Replicant 未初期化)', () => {
    it('未初期化 Replicant 配下でも master import 失敗を ack=Result.error で返し handler は例外を投げない', async () => {
      const mock = createMockNodeCG();
      const masterGateway: MasterCatalogSource = createMasterCatalogGateway(
        () => Promise.reject(new Error('初回ネット断')),
        TEST_NO_MASTER_RETRY,
      );
      const wired = buildWiringFromEnv(mock.api, {
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        masterGateway,
        liveMirrorGateway: createLiveMirrorGateway(createOkLiveWriter(), TEST_NO_LIVE_RETRY),
        now: () => NOW_ISO,
      });

      const catalogRep = mock.getReplicant('gameCatalog');
      expect(catalogRep.value).toBeUndefined();

      const handler = findHandler(wired.handlers, masterImportMessage.name);
      const { ack, spy } = createAckMock();
      await expect(handler({ mode: 'diff' }, ack)).resolves.toBeUndefined();

      const ackResult = readAckResult(spy);
      expect(isErr(ackResult)).toBe(true);
      // Replicant は依然として未初期化(空 Aggregate へのフォールバック源)。
      expect(catalogRep.value).toBeUndefined();
    });

    it('未初期化 LiveSchedule Replicant でも schedule goTo(target=next, commit=false) は ok を返し currentGameId=null/hasNext=false の空表示用 DTO を生成する', async () => {
      const mock = createMockNodeCG();
      const wired = buildWiringFromEnv(mock.api, {
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        masterGateway: createMasterCatalogGateway(
          () => Promise.resolve({ master: [MASTER_HEADER], performer: [] }),
          TEST_NO_MASTER_RETRY,
        ),
        liveMirrorGateway: createLiveMirrorGateway(createOkLiveWriter(), TEST_NO_LIVE_RETRY),
        now: () => NOW_ISO,
      });

      const scheduleRep = mock.getReplicant('liveSchedule');
      expect(scheduleRep.value).toBeUndefined();

      const handler = findHandler(wired.handlers, scheduleGoToMessage.name);
      const { ack, spy } = createAckMock();
      await handler({ target: 'next', commit: false }, ack);

      // 空 LiveSchedule (Aggregate.create([])) の advanceToNext(false) は ok(空) を返すため成功。
      const ackResult = readAckResult(spy);
      expect(isOk(ackResult)).toBe(true);
      if (!isOk(ackResult)) throw new Error('unreachable');
      // 初回プレースホルダの最小要件: currentGameId=null / hasNext=false で graphics 側に
      // 「空状態」を表示させる(レイアウト崩れを起こさない)。
      expect(ackResult.data['currentGameId']).toBeNull();
      expect(ackResult.data['hasNext']).toBe(false);
    });

    it('Replicant 未初期化のまま空 Aggregate を toSnapshot した DTO は graphics 表示用に { entries: [] } / { games: [] } を返す', () => {
      // 直接 Aggregate 生成側を検証することで「未初期化 → 空 Aggregate → 空 DTO」の連鎖を保証する。
      // wire/Replicant 側の挙動はシナリオ A/D-1/D-2 で結合検証済みのため、本ケースは Aggregate 出力の
      // graphics 受け渡し形状(空配列)のみを最終チェックする。
      const emptyCatalog = GameCatalog.create([]);
      if (!isOk(emptyCatalog)) throw new Error('unreachable: 空 GameCatalog');
      expect(emptyCatalog.data.toSnapshot()).toEqual({ games: [] });

      const emptySchedule = LiveSchedule.create({ entries: [] });
      if (!isOk(emptySchedule)) throw new Error('unreachable: 空 LiveSchedule');
      expect(emptySchedule.data.toSnapshot()).toEqual({ entries: [] });
    });
  });
});
