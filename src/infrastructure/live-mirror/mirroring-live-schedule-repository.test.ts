
import { describe, expect, it, vi } from 'vitest';


import { LiveScheduleMirrorSynchronizer } from '@/application/live-schedule-mirror-synchronizer';
import type { LiveSchedulePublicationEntry, LiveSchedulePublisher } from '@/application/live-schedule-publisher';
import { GameCatalog } from '@/domain/game/game-catalog';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { RunDTO } from '@/domain/run/run';
import { Run } from '@/domain/run/run';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import { err, isErr, isOk, ok } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { LiveMirrorSynchronizationQueue } from '@/infrastructure/live-mirror/live-mirror-synchronization-queue';
import { MirroringLiveScheduleRepository } from '@/infrastructure/live-mirror/mirroring-live-schedule-repository';
import { NOOP_APP_METRICS } from '@/infrastructure/metrics/app-metrics';

type LiveScheduleMirrorSynchronizerDeps =
  ConstructorParameters<typeof LiveScheduleMirrorSynchronizer>[0];

type CreateLiveScheduleParams =
  Parameters<typeof LiveSchedule.create>[0];

type LiveMirrorSynchronizationQueueDeps =
  ConstructorParameters<typeof LiveMirrorSynchronizationQueue>[0];

const createMirroringRepository = (
  deps: LiveScheduleMirrorSynchronizerDeps & Omit<LiveMirrorSynchronizationQueueDeps, 'synchronize'> & {
    readonly inner: LiveScheduleRepository;
  },
): MirroringLiveScheduleRepository => {
  const synchronizer = new LiveScheduleMirrorSynchronizer(deps);
  const queue = new LiveMirrorSynchronizationQueue({
    ...deps, synchronize: (schedule): ReturnType<LiveScheduleMirrorSynchronizer['synchronize']> =>
      synchronizer.synchronize(schedule),
  });
  return new MirroringLiveScheduleRepository({
    inner: deps.inner, requestSynchronization: (schedule): void => { queue.request(schedule); },
  });
};

// ── helper ────────────────────────────────────────────────

const NOW_ISO = '2026-06-21T13:00:00.000Z';

const makeSchedule = (params: CreateLiveScheduleParams): LiveSchedule => {
  const result = LiveSchedule.create(params);
  if (!isOk(result)) throw new Error('テスト前提崩れ: LiveSchedule.create');
  return result.data;
};

const makeInnerRepo = (
  loaded?: LiveSchedule,
  saveResult: ReturnType<LiveScheduleRepository['save']> = ok(undefined),
): {
  readonly repo: LiveScheduleRepository;
  readonly load: ReturnType<typeof vi.fn>;
  readonly save: ReturnType<typeof vi.fn>;
} => {
  const load = vi.fn(() =>
    loaded === undefined
      ? LiveSchedule.create({ entries: [] })
      : ok(loaded),
  );
  const save = vi.fn(() => saveResult);
  return { repo: { load, save }, load, save };
};

const stubEmptyCatalog = (): GameCatalogRepository => {
  const empty = GameCatalog.create([]);
  if (!isOk(empty)) throw new Error('テスト前提崩れ: GameCatalog.create');
  return {
    load: () => ok(empty.data),
    save: vi.fn(() => ok(undefined)),
  };
};

const failingCatalog = (cause: AppError): GameCatalogRepository => ({
  load: () => err(cause),
  save: vi.fn(() => ok(undefined)),
});

const stubEmptyRunRepo = (): RunRepository => ({
  findByGameId: () => ok(undefined),
  save: vi.fn(() => ok(undefined)),
  remove: () => ok(undefined),
  removeAll: () => ok(undefined),
});

const failingRunRepo = (cause: AppError): RunRepository => ({
  findByGameId: () => err(cause),
  save: vi.fn(() => ok(undefined)),
  remove: () => ok(undefined),
  removeAll: () => ok(undefined),
});

const runRepoWithAnchor = (gameId: string): RunRepository => {
  const dto: RunDTO = {
    gameId,
    anchor: { actualStartTime: NOW_ISO },
    correctionOffsetSeconds: 0,
    runnerStates: [{ performerId: 'p-1', status: 'running', pausedAccumulationSeconds: 0 }],
  };
  const run = Run.reconstruct(dto);
  if (!isOk(run)) throw new Error('テスト前提崩れ: Run.reconstruct');
  return {
    findByGameId: () => ok(run.data),
    save: vi.fn(() => ok(undefined)),
    remove: () => ok(undefined),
    removeAll: () => ok(undefined),
  };
};

const mockMirrorGateway = (
  result: Awaited<ReturnType<LiveSchedulePublisher['mirror']>> = ok('written'),
): {
  readonly gateway: LiveSchedulePublisher;
  readonly mirror: ReturnType<typeof vi.fn<LiveSchedulePublisher['mirror']>>;
} => {
  const mirror = vi.fn<LiveSchedulePublisher['mirror']>(() => Promise.resolve(result));
  return { gateway: { mirror }, mirror };
};

const throwingMirrorGateway = (
  cause: Readonly<Error>,
): {
  readonly gateway: LiveSchedulePublisher;
  readonly mirror: ReturnType<typeof vi.fn<LiveSchedulePublisher['mirror']>>;
} => {
  const mirror = vi.fn<LiveSchedulePublisher['mirror']>(() => Promise.reject(cause));
  return { gateway: { mirror }, mirror };
};

// マイクロタスク待機: 直列化された mirror Promise 連鎖を実テストで観測可能にする。
// 直列化により 1 本目完了 → pending 引取 → 2 本目発火まで数段の await を挟むため多めに消化する。
const flushMicrotasks = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

// テスト fixture: mirror gateway の解決タイミングを後から制御する pending Promise factory。
// 1 本目を保留したまま追加 save を差し込み、in-flight 中の直列化・合体を精密に観測するために使う。
const buildDeferred = <T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} => {
  const deferred: { resolve: (value: T) => void } = {
    resolve: () => undefined,
  };
  const promise = new Promise<T>((resolve) => {
    // eslint-disable-next-line functional/immutable-data -- テスト fixture: deferred の resolve を後から呼ぶための保存
    deferred.resolve = resolve;
  });
  return { promise, resolve: deferred.resolve };
};

// 進行操作は短時間に複数 save を連鎖させるため、mirror エントリ数の差で
// どの schedule snapshot が書き出されたかを識別する(entries 数 = ProgressEntry 数)。
const scheduleWithEntries = (count: number): LiveSchedule =>
  makeSchedule({
    entries: Array.from({ length: count }, (_unused, index) => ({
      gameId: `g-${index}`,
      status: 'scheduled',
    })),
  });

const mirrorEntriesOfCall = (
  mirror: ReturnType<typeof vi.fn<LiveSchedulePublisher['mirror']>>,
  callIndex: number,
): readonly LiveSchedulePublicationEntry[] => {
  const entries = mirror.mock.calls[callIndex]?.[0];
  if (entries === undefined) throw new Error('公開が呼ばれていません');
  return entries;
};

// ── テスト ────────────────────────────────────────────────

describe('MirroringLiveScheduleRepository', () => {
  describe('load', () => {
    it('inner.load を委譲して返す(decorator は read 側に介入しない)', () => {
      const schedule = makeSchedule({ entries: [] });
      const inner = makeInnerRepo(schedule);
      const mirror = mockMirrorGateway();
      const decorator = createMirroringRepository({
        onMirrorFailure: (): void => undefined,
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        inner: inner.repo,
        gameCatalogRepository: stubEmptyCatalog(),
        runRepository: stubEmptyRunRepo(),
        mirrorGateway: mirror.gateway,
      });

      const result = decorator.load();

      expect(inner.load).toHaveBeenCalledTimes(1);
      expect(isOk(result)).toBe(true);
    });

    it('inner.load 失敗時もそのまま伝播し mirror は発火しない', async () => {
      const failure = appError('VALIDATION', '不変条件違反');
      const inner: LiveScheduleRepository = {
        load: () => err(failure),
        save: vi.fn(() => ok(undefined)),
      };
      const mirror = mockMirrorGateway();
      const decorator = createMirroringRepository({
        onMirrorFailure: (): void => undefined,
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        inner,
        gameCatalogRepository: stubEmptyCatalog(),
        runRepository: stubEmptyRunRepo(),
        mirrorGateway: mirror.gateway,
      });

      const result = decorator.load();

      expect(isErr(result)).toBe(true);
      await flushMicrotasks();
      expect(mirror.mirror).not.toHaveBeenCalled();
    });
  });

  describe('save', () => {
    it('inner.save 成功時に mirror を 1 回・LiveSchedulePublicationEntry[] を引き渡す', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g-current', status: 'current' },
          { gameId: 'g-next', status: 'scheduled' },
        ],
      });
      const inner = makeInnerRepo();
      const mirror = mockMirrorGateway();
      const decorator = createMirroringRepository({
        onMirrorFailure: (): void => undefined,
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        inner: inner.repo,
        gameCatalogRepository: stubEmptyCatalog(),
        runRepository: stubEmptyRunRepo(),
        mirrorGateway: mirror.gateway,
      });

      const result = decorator.save(schedule);
      expect(isOk(result)).toBe(true);
      expect(inner.save).toHaveBeenCalledTimes(1);
      expect(inner.save).toHaveBeenCalledWith(schedule);

      await flushMicrotasks();
      expect(mirror.mirror).toHaveBeenCalledTimes(1);
      const arg = mirrorEntriesOfCall(mirror.mirror, 0);
      expect(arg).toEqual([
        { startTime: '', gameTitle: '', category: '', runnerNames: [], platform: '', estimateSeconds: 0 },
        { startTime: '', gameTitle: '', category: '', runnerNames: [], platform: '', estimateSeconds: 0 },
      ]);
    });

    it('inner.save 失敗時は err を伝播し mirror を発火しない(影響遮断)', async () => {
      const schedule = makeSchedule({ entries: [] });
      const failure = appError('EXTERNAL', 'Replicant write fail');
      const inner = makeInnerRepo(undefined, err(failure));
      const mirror = mockMirrorGateway();
      const decorator = createMirroringRepository({
        onMirrorFailure: (): void => undefined,
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        inner: inner.repo,
        gameCatalogRepository: stubEmptyCatalog(),
        runRepository: stubEmptyRunRepo(),
        mirrorGateway: mirror.gateway,
      });

      const result = decorator.save(schedule);

      expect(isErr(result)).toBe(true);
      if (!isErr(result)) throw new Error('unreachable');
      expect(result.error.code).toBe('EXTERNAL');
      await flushMicrotasks();
      expect(mirror.mirror).not.toHaveBeenCalled();
    });

    it('mirror 失敗(gateway が err を返す)でも save は ok のまま・onMirrorFailure に通知される', async () => {
      const schedule = makeSchedule({ entries: [] });
      const inner = makeInnerRepo();
      const mirrorErr = appError('EXTERNAL', 'sheets 書出し断');
      const mirror = mockMirrorGateway(err(mirrorErr));
      const onMirrorFailure = vi.fn<(cause: AppError) => void>();
      const decorator = createMirroringRepository({
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        inner: inner.repo,
        gameCatalogRepository: stubEmptyCatalog(),
        runRepository: stubEmptyRunRepo(),
        mirrorGateway: mirror.gateway,
        onMirrorFailure,
      });

      const result = decorator.save(schedule);

      expect(isOk(result)).toBe(true);
      await flushMicrotasks();
      expect(mirror.mirror).toHaveBeenCalledTimes(1);
      expect(onMirrorFailure).toHaveBeenCalledTimes(1);
      expect(onMirrorFailure).toHaveBeenCalledWith(mirrorErr);
    });

    it('mirror gateway が例外で reject しても save は ok・onMirrorFailure に EXTERNAL でラップして通知', async () => {
      const schedule = makeSchedule({ entries: [] });
      const inner = makeInnerRepo();
      const mirror = throwingMirrorGateway(new Error('ネット断'));
      const onMirrorFailure = vi.fn<(cause: AppError) => void>();
      const decorator = createMirroringRepository({
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        inner: inner.repo,
        gameCatalogRepository: stubEmptyCatalog(),
        runRepository: stubEmptyRunRepo(),
        mirrorGateway: mirror.gateway,
        onMirrorFailure,
      });

      const result = decorator.save(schedule);

      expect(isOk(result)).toBe(true);
      await flushMicrotasks();
      expect(onMirrorFailure).toHaveBeenCalledTimes(1);
      const cause = onMirrorFailure.mock.calls[0]?.[0];
      expect(cause?.code).toBe('EXTERNAL');
    });

    it('GameCatalogRepository.load 失敗時は mirror を発火せず onMirrorFailure に元エラーを通知', async () => {
      const schedule = makeSchedule({ entries: [] });
      const inner = makeInnerRepo();
      const catalogErr = appError('EXTERNAL', 'catalog 読込断');
      const mirror = mockMirrorGateway();
      const onMirrorFailure = vi.fn<(cause: AppError) => void>();
      const decorator = createMirroringRepository({
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        inner: inner.repo,
        gameCatalogRepository: failingCatalog(catalogErr),
        runRepository: stubEmptyRunRepo(),
        mirrorGateway: mirror.gateway,
        onMirrorFailure,
      });

      const result = decorator.save(schedule);

      expect(isOk(result)).toBe(true);
      await flushMicrotasks();
      expect(mirror.mirror).not.toHaveBeenCalled();
      expect(onMirrorFailure).toHaveBeenCalledWith(catalogErr);
    });

    it('RunRepository.findByGameId 失敗時(current 行あり)は mirror を発火せず onMirrorFailure に通知', async () => {
      const schedule = makeSchedule({
        entries: [{ gameId: 'g-current', status: 'current' }],
      });
      const inner = makeInnerRepo();
      const runErr = appError('EXTERNAL', 'run 読込断');
      const mirror = mockMirrorGateway();
      const onMirrorFailure = vi.fn<(cause: AppError) => void>();
      const decorator = createMirroringRepository({
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        inner: inner.repo,
        gameCatalogRepository: stubEmptyCatalog(),
        runRepository: failingRunRepo(runErr),
        mirrorGateway: mirror.gateway,
        onMirrorFailure,
      });

      const result = decorator.save(schedule);

      expect(isOk(result)).toBe(true);
      await flushMicrotasks();
      expect(mirror.mirror).not.toHaveBeenCalled();
      expect(onMirrorFailure).toHaveBeenCalledWith(runErr);
    });

    it('current 行が無いときは run repo を引かずに mirror が空エントリで発火する', async () => {
      const schedule = makeSchedule({ entries: [] });
      const inner = makeInnerRepo();
      const findByGameId = vi.fn(() => ok(undefined));
      const runRepo: RunRepository = {
        findByGameId,
        save: vi.fn(() => ok(undefined)),
        remove: vi.fn(() => ok(undefined)),
        removeAll: vi.fn(() => ok(undefined)),
      };
      const mirror = mockMirrorGateway();
      const decorator = createMirroringRepository({
        onMirrorFailure: (): void => undefined,
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        inner: inner.repo,
        gameCatalogRepository: stubEmptyCatalog(),
        runRepository: runRepo,
        mirrorGateway: mirror.gateway,
      });

      decorator.save(schedule);
      await flushMicrotasks();

      // current 不在のため run repo は引かれない (早期 return)。
      expect(findByGameId).not.toHaveBeenCalled();
      expect(mirror.mirror).toHaveBeenCalledWith([]);
    });

    it('current 行と Run.anchor がそろっていれば startTime に anchor を採用する', async () => {
      const schedule = makeSchedule({
        entries: [{ gameId: 'g-current', status: 'current' }],
      });
      const inner = makeInnerRepo();
      const mirror = mockMirrorGateway();
      const decorator = createMirroringRepository({
        onMirrorFailure: (): void => undefined,
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        inner: inner.repo,
        gameCatalogRepository: stubEmptyCatalog(),
        runRepository: runRepoWithAnchor('g-current'),
        mirrorGateway: mirror.gateway,
      });

      decorator.save(schedule);
      await flushMicrotasks();

      const arg = mirrorEntriesOfCall(mirror.mirror, 0);
      expect(arg).toEqual([
        { startTime: NOW_ISO, gameTitle: '', category: '', runnerNames: [], platform: '', estimateSeconds: 0 },
      ]);
    });

    it('inner.save 内部例外は decorator が捕捉せず素通り (Repository 規約: save は同期 Result を返す)', () => {
      const schedule = makeSchedule({ entries: [] });
      const inner: LiveScheduleRepository = {
        load: () => LiveSchedule.create({ entries: [] }),
        save: () => {
          throw new Error('Repository 規約違反 (本来は err を返すべき)');
        },
      };
      const mirror = mockMirrorGateway();
      const decorator = createMirroringRepository({
        onMirrorFailure: (): void => undefined,
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        inner,
        gameCatalogRepository: stubEmptyCatalog(),
        runRepository: stubEmptyRunRepo(),
        mirrorGateway: mirror.gateway,
      });

      expect(() => decorator.save(schedule)).toThrow();
      expect(mirror.mirror).not.toHaveBeenCalled();
    });

    it('前 mirror の完了後に来た連続 save は直列に各 save ぶん発火する(重ならなければ合体しない)', async () => {
      const schedule = makeSchedule({ entries: [] });
      const inner = makeInnerRepo();
      const mirror = mockMirrorGateway();
      const decorator = createMirroringRepository({
        onMirrorFailure: (): void => undefined,
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        inner: inner.repo,
        gameCatalogRepository: stubEmptyCatalog(),
        runRepository: stubEmptyRunRepo(),
        mirrorGateway: mirror.gateway,
      });

      // 各 save の mirror が完了してから次を撃つため in-flight が重ならず、合体は起きない。
      decorator.save(schedule);
      await flushMicrotasks();
      decorator.save(schedule);
      await flushMicrotasks();
      decorator.save(schedule);
      await flushMicrotasks();

      expect(mirror.mirror).toHaveBeenCalledTimes(3);
    });

    it('1 本目の mirror 未解決中の 2 回目 save は同時実行されず、完了後に最新 schedule で 1 回だけ追い実行される(直列化・順序保証)', async () => {
      const first = scheduleWithEntries(1);
      const latest = scheduleWithEntries(2);
      const inner = makeInnerRepo();
      const firstMirror = buildDeferred<Awaited<ReturnType<LiveSchedulePublisher['mirror']>>>();
      const mirror = vi
        .fn<LiveSchedulePublisher['mirror']>()
        .mockReturnValueOnce(firstMirror.promise)
        .mockReturnValue(Promise.resolve(ok('written')));
      const decorator = createMirroringRepository({
        onMirrorFailure: (): void => undefined,
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        inner: inner.repo,
        gameCatalogRepository: stubEmptyCatalog(),
        runRepository: stubEmptyRunRepo(),
        mirrorGateway: { mirror },
      });

      decorator.save(first);
      decorator.save(latest);

      // 1 本目が未解決の間、2 本目は発火しない(gateway.mirror の同時実行が起きない)。
      await flushMicrotasks();
      expect(mirror).toHaveBeenCalledTimes(1);
      expect(mirrorEntriesOfCall(mirror, 0)).toHaveLength(1);

      // 1 本目解決 → pending の最新 snapshot (latest) を 1 回だけ追い実行する(計 2 回・新旧順)。
      firstMirror.resolve(ok('written'));
      await flushMicrotasks();
      expect(mirror).toHaveBeenCalledTimes(2);
      expect(mirrorEntriesOfCall(mirror, 1)).toHaveLength(2);
    });

    it('in-flight 中の 3 連続 save は中間が合体され、最初と最新のみ計 2 回 mirror される', async () => {
      const firstSchedule = scheduleWithEntries(1);
      const middleSchedule = scheduleWithEntries(2);
      const latestSchedule = scheduleWithEntries(3);
      const inner = makeInnerRepo();
      const firstMirror = buildDeferred<Awaited<ReturnType<LiveSchedulePublisher['mirror']>>>();
      const mirror = vi
        .fn<LiveSchedulePublisher['mirror']>()
        .mockReturnValueOnce(firstMirror.promise)
        .mockReturnValue(Promise.resolve(ok('written')));
      const decorator = createMirroringRepository({
        onMirrorFailure: (): void => undefined,
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        inner: inner.repo,
        gameCatalogRepository: stubEmptyCatalog(),
        runRepository: stubEmptyRunRepo(),
        mirrorGateway: { mirror },
      });

      decorator.save(firstSchedule);
      decorator.save(middleSchedule);
      decorator.save(latestSchedule);

      await flushMicrotasks();
      expect(mirror).toHaveBeenCalledTimes(1);

      firstMirror.resolve(ok('written'));
      await flushMicrotasks();

      // 中間 (middleSchedule) は合体され skip。最初と最新の計 2 回のみ・新旧順。
      expect(mirror).toHaveBeenCalledTimes(2);
      expect(mirrorEntriesOfCall(mirror, 0)).toHaveLength(1);
      expect(mirrorEntriesOfCall(mirror, 1)).toHaveLength(3);
    });

    it('合体後に発火した 2 本目の mirror が失敗しても onMirrorFailure に通知される', async () => {
      const first = scheduleWithEntries(1);
      const latest = scheduleWithEntries(1);
      const inner = makeInnerRepo();
      const firstMirror = buildDeferred<Awaited<ReturnType<LiveSchedulePublisher['mirror']>>>();
      const secondErr = appError('EXTERNAL', '2 本目 sheets 書出し断');
      const mirror = vi
        .fn<LiveSchedulePublisher['mirror']>()
        .mockReturnValueOnce(firstMirror.promise)
        .mockReturnValueOnce(Promise.resolve(err(secondErr)));
      const onMirrorFailure = vi.fn<(cause: AppError) => void>();
      const decorator = createMirroringRepository({
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        inner: inner.repo,
        gameCatalogRepository: stubEmptyCatalog(),
        runRepository: stubEmptyRunRepo(),
        mirrorGateway: { mirror },
        onMirrorFailure,
      });

      decorator.save(first);
      decorator.save(latest);
      await flushMicrotasks();
      firstMirror.resolve(ok('written'));
      await flushMicrotasks();

      expect(mirror).toHaveBeenCalledTimes(2);
      expect(onMirrorFailure).toHaveBeenCalledTimes(1);
      expect(onMirrorFailure).toHaveBeenCalledWith(secondErr);
    });

    it('inner.save 成功と失敗が混在しても、成功した呼出ぶんだけ mirror が発火する', async () => {
      const schedule = makeSchedule({ entries: [] });
      const inner: {
        readonly repo: LiveScheduleRepository;
        readonly save: ReturnType<typeof vi.fn>;
      } = ((): {
        readonly repo: LiveScheduleRepository;
        readonly save: ReturnType<typeof vi.fn>;
      } => {
        const save = vi
          .fn<LiveScheduleRepository['save']>()
          .mockReturnValueOnce(ok(undefined))
          .mockReturnValueOnce(err(appError('EXTERNAL', 'fail')))
          .mockReturnValueOnce(ok(undefined));
        return {
          repo: {
            load: () => LiveSchedule.create({ entries: [] }),
            save,
          },
          save,
        };
      })();
      const mirror = mockMirrorGateway();
      const decorator = createMirroringRepository({
        onMirrorFailure: (): void => undefined,
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        inner: inner.repo,
        gameCatalogRepository: stubEmptyCatalog(),
        runRepository: stubEmptyRunRepo(),
        mirrorGateway: mirror.gateway,
      });

      decorator.save(schedule);
      decorator.save(schedule);
      decorator.save(schedule);

      await flushMicrotasks();
      expect(mirror.mirror).toHaveBeenCalledTimes(2);
    });
  });
});
