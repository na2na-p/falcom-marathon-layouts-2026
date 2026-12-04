import { describe, expect, it, vi } from 'vitest';

import { reconcileImportedSchedule } from '@/application/reconcile-imported-schedule';
import { ensureRunForCurrent } from '@/application/run-lifecycle';
import type { ActiveRunDTO } from '@/application/run-observation-contract';
import type { CreateGameParams } from '@/domain/game/game';
import { Game } from '@/domain/game/game';
import { GameCatalog } from '@/domain/game/game-catalog';
import { createGameId } from '@/domain/game/game-id';
import { createPerformerId } from '@/domain/performer/performer-id';
import { LiveSchedule, type LiveScheduleDTO } from '@/domain/progress/live-schedule';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import { computeTimerStatus, Run } from '@/domain/run/run';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isOk, ok } from '@/domain/shared/result';
import { createWallClockTime } from '@/domain/time/wall-clock-time';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { LiveScheduleReplicantRepository } from '@/infrastructure/replicant/live-schedule-replicant-repository';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';
import { RunReplicantRepository } from '@/infrastructure/replicant/run-replicant-repository';

type SaveMock = ReturnType<
  typeof vi.fn<(schedule: LiveSchedule) => Result<void, AppError>>
>;

const firstSavedSchedule = (mock: SaveMock): LiveSchedule => {
  const firstCall = mock.mock.calls[0];
  if (firstCall === undefined) throw new Error('save が呼ばれていない');
  return firstCall[0];
};

const NOW_ISO = '2026-06-21T13:00:00.000Z';

const makeGame = (id: string, overrides: Partial<CreateGameParams> = {}): Game => {
  const created = Game.create({
    id,
    title: `Game ${id}`,
    estimateSeconds: 20 * 60,
    defaultPrepSeconds: 60,
    performers: [{ id: `${id}-p1`, displayName: 'R', role: 'runner' }],
    ...overrides,
  });
  if (!isOk(created)) throw new Error('テスト前提崩れ: Game.create 失敗');
  return created.data;
};

const catalogRepoFromGames = (games: readonly Game[]): GameCatalogRepository => {
  const catalog = GameCatalog.create(games);
  if (!isOk(catalog)) throw new Error('テスト前提崩れ: GameCatalog.create 失敗');
  return {
    load: () => ok(catalog.data),
    save: vi.fn(() => ok(undefined)),
  };
};

const runRepoStub = (
  byGameId: ReadonlyMap<string, Run>,
  options: { readonly findError?: AppError } = {},
): RunRepository => ({
  findByGameId: (gameId): Result<Run | undefined, AppError> => {
    if (options.findError !== undefined) return err(options.findError);
    return ok(byGameId.get(gameId));
  },
  save: vi.fn(() => ok(undefined)),
  remove: vi.fn(() => ok(undefined)),
  removeAll: vi.fn(() => ok(undefined)),
});

const makeStartedRun = (gameId: string, anchorIso: string): Run => {
  const gameIdResult = createGameId(gameId);
  if (!isOk(gameIdResult)) throw new Error('テスト前提崩れ: GameId');
  const performerIdResult = createPerformerId(`${gameId}-p1`);
  if (!isOk(performerIdResult)) throw new Error('テスト前提崩れ: PerformerId');
  const anchorTime = createWallClockTime(anchorIso);
  if (!isOk(anchorTime)) throw new Error('テスト前提崩れ: WallClockTime');
  const created = Run.create(gameIdResult.data, [performerIdResult.data]);
  if (!isOk(created)) throw new Error('テスト前提崩れ: Run.create 失敗');
  const started = created.data.start(anchorTime.data);
  if (!isOk(started)) throw new Error('テスト前提崩れ: Run.start 失敗');
  return started.data;
};

describe('reconcileImportedSchedule', () => {
  const emptyLiveScheduleRepo = (): LiveScheduleRepository & {
    readonly saveMock: SaveMock;
  } => {
    const empty = LiveSchedule.create({ entries: [] });
    if (!isOk(empty)) throw new Error('テスト前提崩れ: LiveSchedule.create 失敗');
    const saveMock: SaveMock = vi.fn(() => ok(undefined));
    return {
      load: () => ok(empty.data),
      save: saveMock,
      saveMock,
    };
  };

  it('replace mode: schedule game のみを時刻昇順で並べ、backup game は entries に積まず catalog 側に残す', () => {
    const games = [makeGame('s2'), makeGame('s1'), makeGame('b1')];
    const catalogRepo = catalogRepoFromGames(games);
    const liveRepo = emptyLiveScheduleRepo();

    const ok1 = reconcileImportedSchedule(
      liveRepo,
      catalogRepo,
      runRepoStub(new Map()),
      'replace',
      [
        { gameId: 's1', scheduledTime: '2026-06-23T10:00:00.000Z' },
        { gameId: 's2', scheduledTime: '2026-06-23T12:00:00.000Z' },
        { gameId: 'b1', scheduledTime: '2026-06-23T09:00:00.000Z' },
      ],
      ['b1'],
      [],
    );

    expect(ok1).toBe(true);
    expect(liveRepo.saveMock).toHaveBeenCalledTimes(1);
    const saved = firstSavedSchedule(liveRepo.saveMock);
    const snapshot = saved.toSnapshot();
    expect(snapshot.entries.map((entry) => entry.gameId)).toEqual(['s1', 's2']);
    expect(snapshot.entries[0]?.scheduledStartTime).toBe(
      '2026-06-23T10:00:00.000Z',
    );
    expect(snapshot.entries.find((e) => e.gameId === 'b1')).toBeUndefined();
  });

  it('replace mode: 時刻が無い schedule game は末尾(挿入順)に置く', () => {
    const games = [makeGame('s1'), makeGame('s2'), makeGame('s3')];
    const catalogRepo = catalogRepoFromGames(games);
    const liveRepo = emptyLiveScheduleRepo();

    const ok1 = reconcileImportedSchedule(
      liveRepo,
      catalogRepo,
      runRepoStub(new Map()),
      'replace',
      [{ gameId: 's2', scheduledTime: '2026-06-23T10:00:00.000Z' }],
      [],
      [],
    );

    expect(ok1).toBe(true);
    const saved = firstSavedSchedule(liveRepo.saveMock);
    expect(saved.toSnapshot().entries.map((entry) => entry.gameId)).toEqual([
      's2',
      's1',
      's3',
    ]);
  });

  it('diff mode: 既存 entries は維持し、未登録の schedule game のみを末尾に時刻順で追加する(backup game は entries に積まない)', () => {
    const games = [makeGame('s1'), makeGame('s2'), makeGame('s3'), makeGame('b1')];
    const catalogRepo = catalogRepoFromGames(games);
    const existing = LiveSchedule.create({
      entries: [{ gameId: 's1', status: 'scheduled' }],
    });
    if (!isOk(existing)) throw new Error('テスト前提崩れ');
    const saveMock: SaveMock = vi.fn(() => ok(undefined));
    const liveRepo: LiveScheduleRepository = {
      load: () => ok(existing.data),
      save: saveMock,
    };

    const ok1 = reconcileImportedSchedule(
      liveRepo,
      catalogRepo,
      runRepoStub(new Map()),
      'diff',
      [
        { gameId: 's3', scheduledTime: '2026-06-23T11:00:00.000Z' },
        { gameId: 's2', scheduledTime: '2026-06-23T10:00:00.000Z' },
      ],
      ['b1'],
      games.map((game) => game.id),
    );

    expect(ok1).toBe(true);
    const saved = firstSavedSchedule(saveMock);
    expect(saved.toSnapshot().entries.map((entry) => entry.gameId)).toEqual([
      's1',
      's2',
      's3',
    ]);
    expect(saved.toSnapshot().entries.find((e) => e.gameId === 'b1')).toBeUndefined();
  });

  it('diff mode: 既存 scheduled entry のシート値を更新し、手動上書きと対象外 entry を保つ', () => {
    const games = [
      makeGame('scheduled', { defaultPrepSeconds: 20 * 60 }),
      makeGame('current', { defaultPrepSeconds: 20 * 60 }),
      makeGame('closing', { defaultPrepSeconds: 20 * 60 }),
      makeGame('finished', { defaultPrepSeconds: 20 * 60 }),
      makeGame('cancelled', { defaultPrepSeconds: 20 * 60 }),
      makeGame('backup', { defaultPrepSeconds: 20 * 60 }),
    ];
    const catalogRepo = catalogRepoFromGames(games);
    const original = LiveSchedule.create({
      entries: [
        {
          gameId: 'scheduled', status: 'scheduled', prepTimeSeconds: 600,
          scheduledStartTime: '2026-06-23T09:00:00.000Z',
          overridePrepTimeSeconds: 900,
          overrideScheduledTime: '2026-06-23T09:30:00.000Z',
        },
        { gameId: 'current', status: 'finished', prepTimeSeconds: 600,
          actualStartTime: '2026-06-23T08:00:00.000Z' },
        { gameId: 'closing', status: 'closing', prepTimeSeconds: 600, actualStartTime: '2026-06-23T08:00:00.000Z' },
        { gameId: 'finished', status: 'finished', prepTimeSeconds: 600, actualStartTime: '2026-06-23T08:00:00.000Z' },
        { gameId: 'cancelled', status: 'cancelled', prepTimeSeconds: 600 },
        { gameId: 'backup', status: 'scheduled', prepTimeSeconds: 600, isBackup: true,
          scheduledStartTime: '2026-06-23T09:00:00.000Z' },
      ],
    });
    if (!isOk(original)) throw new Error('テスト前提崩れ');
    const saveMock: SaveMock = vi.fn(() => ok(undefined));
    const liveRepo: LiveScheduleRepository = { load: () => ok(original.data), save: saveMock };

    const succeeded = reconcileImportedSchedule(
      liveRepo, catalogRepo, runRepoStub(new Map()), 'diff',
      [{ gameId: 'scheduled', scheduledTime: '2026-06-23T10:00:00.000Z' },
        { gameId: 'backup', scheduledTime: '2026-06-23T10:00:00.000Z' }],
      [], games.map((game) => game.id),
    );

    expect(succeeded).toBe(true);
    const entries = firstSavedSchedule(saveMock).toSnapshot().entries;
    expect(entries[0]).toEqual({
      gameId: 'scheduled', status: 'scheduled', prepTimeSeconds: 1200,
      scheduledStartTime: '2026-06-23T10:00:00.000Z',
      overridePrepTimeSeconds: 900,
      overrideScheduledTime: '2026-06-23T09:30:00.000Z',
    });
    expect(entries.slice(1)).toEqual(original.data.toSnapshot().entries.slice(1));
  });

  it('diff mode: シート時刻が無くなった scheduled entry の古い時刻を取り除く', () => {
    const original = LiveSchedule.create({
      entries: [{ gameId: 's1', status: 'current', prepTimeSeconds: 600 }, {
        gameId: 's2', status: 'scheduled', prepTimeSeconds: 600,
        scheduledStartTime: '2026-06-23T09:00:00.000Z',
      }, { gameId: 'omitted', status: 'scheduled', prepTimeSeconds: 600,
        scheduledStartTime: '2026-06-23T09:30:00.000Z',
      }],
    });
    if (!isOk(original)) throw new Error('テスト前提崩れ');
    const saveMock: SaveMock = vi.fn(() => ok(undefined));
    const liveRepo: LiveScheduleRepository = { load: () => ok(original.data), save: saveMock };

    const succeeded = reconcileImportedSchedule(
      liveRepo, catalogRepoFromGames([makeGame('s1'), makeGame('s2', { defaultPrepSeconds: 1200 }),
        makeGame('omitted', { defaultPrepSeconds: 1200 })]),
      runRepoStub(new Map()), 'diff', [], [], ['s1', 's2'],
    );

    expect(succeeded).toBe(true);
    expect(firstSavedSchedule(saveMock).toSnapshot().entries[1]).toEqual({
      gameId: 's2', status: 'scheduled', prepTimeSeconds: 1200,
    });
    expect(firstSavedSchedule(saveMock).toSnapshot().entries[2]).toEqual(original.data.toSnapshot().entries[2]);
  });

  it('catalog 読込失敗時は save を呼ばず false を返す(best-effort)', () => {
    const catalogRepo: GameCatalogRepository = {
      load: () => err(appError('INTERNAL', 'catalog 破損')),
      save: vi.fn(() => ok(undefined)),
    };
    const liveRepo = emptyLiveScheduleRepo();

    const ok1 = reconcileImportedSchedule(
      liveRepo,
      catalogRepo,
      runRepoStub(new Map()),
      'replace',
      [],
      [],
      [],
    );

    expect(ok1).toBe(false);
    expect(liveRepo.saveMock).not.toHaveBeenCalled();
  });

  it('replace mode: master の defaultPrepSeconds を各 entry の prepTimeSeconds に転写する(準備時間 0 表示防止)', () => {
    const games = [
      makeGame('s1', { defaultPrepSeconds: 5 * 60 }),
      makeGame('s2', { defaultPrepSeconds: 7 * 60 }),
    ];
    const catalogRepo = catalogRepoFromGames(games);
    const liveRepo = emptyLiveScheduleRepo();

    const ok1 = reconcileImportedSchedule(
      liveRepo,
      catalogRepo,
      runRepoStub(new Map()),
      'replace',
      [
        { gameId: 's1', scheduledTime: '2026-06-23T10:00:00.000Z' },
        { gameId: 's2', scheduledTime: '2026-06-23T12:00:00.000Z' },
      ],
      [],
      [],
    );

    expect(ok1).toBe(true);
    const saved = firstSavedSchedule(liveRepo.saveMock);
    const snapshot = saved.toSnapshot();
    expect(snapshot.entries[0]?.prepTimeSeconds).toBe(5 * 60);
    expect(snapshot.entries[1]?.prepTimeSeconds).toBe(7 * 60);
  });

  it('diff mode: 未登録の game を append する際も master の defaultPrepSeconds を prepTimeSeconds に転写する', () => {
    const games = [makeGame('s1'), makeGame('s2', { defaultPrepSeconds: 9 * 60 })];
    const catalogRepo = catalogRepoFromGames(games);
    const existing = LiveSchedule.create({
      entries: [{ gameId: 's1', status: 'scheduled' }],
    });
    if (!isOk(existing)) throw new Error('テスト前提崩れ');
    const saveMock: SaveMock = vi.fn(() => ok(undefined));
    const liveRepo: LiveScheduleRepository = {
      load: () => ok(existing.data),
      save: saveMock,
    };

    const ok1 = reconcileImportedSchedule(
      liveRepo,
      catalogRepo,
      runRepoStub(new Map()),
      'diff',
      [{ gameId: 's2', scheduledTime: '2026-06-23T10:00:00.000Z' }],
      [],
      ['s2'],
    );

    expect(ok1).toBe(true);
    const saved = firstSavedSchedule(saveMock);
    const appended = saved
      .toSnapshot()
      .entries.find((entry) => entry.gameId === 's2');
    expect(appended?.prepTimeSeconds).toBe(9 * 60);
  });

  it('replace mode: ensureCurrent が先頭 scheduled を current に昇格させて保存する(不変条件「entries>0⇒current=1」)', () => {
    const games = [makeGame('s1'), makeGame('s2')];
    const catalogRepo = catalogRepoFromGames(games);
    const liveRepo = emptyLiveScheduleRepo();

    const ok1 = reconcileImportedSchedule(
      liveRepo,
      catalogRepo,
      runRepoStub(new Map()),
      'replace',
      [
        { gameId: 's1', scheduledTime: '2026-06-23T10:00:00.000Z' },
        { gameId: 's2', scheduledTime: '2026-06-23T12:00:00.000Z' },
      ],
      [],
      [],
    );

    expect(ok1).toBe(true);
    const saved = firstSavedSchedule(liveRepo.saveMock);
    const snapshot = saved.toSnapshot();
    expect(snapshot.entries[0]?.status).toBe('current');
    expect(snapshot.entries[1]?.status).toBe('scheduled');
  });

  it('diff mode: 初回取込で entries 空から append された直後でも先頭 scheduled が current に昇格して保存される', () => {
    const games = [makeGame('s1'), makeGame('s2')];
    const catalogRepo = catalogRepoFromGames(games);
    const empty = LiveSchedule.create({ entries: [] });
    if (!isOk(empty)) throw new Error('テスト前提崩れ');
    const saveMock: SaveMock = vi.fn(() => ok(undefined));
    const liveRepo: LiveScheduleRepository = {
      load: () => ok(empty.data),
      save: saveMock,
    };

    const ok1 = reconcileImportedSchedule(
      liveRepo,
      catalogRepo,
      runRepoStub(new Map()),
      'diff',
      [
        { gameId: 's1', scheduledTime: '2026-06-23T10:00:00.000Z' },
        { gameId: 's2', scheduledTime: '2026-06-23T12:00:00.000Z' },
      ],
      [],
      games.map((game) => game.id),
    );

    expect(ok1).toBe(true);
    const saved = firstSavedSchedule(saveMock);
    expect(saved.toSnapshot().entries[0]?.status).toBe('current');
  });

  const runRepoHoldingStartedRun = (
    gameId: string,
  ): {
    readonly repo: RunRepository;
    readonly removeAllMock: ReturnType<
      typeof vi.fn<() => Result<void, AppError>>
    >;
    readonly activeRunReplicant: ReplicantValueStore<ActiveRunDTO>;
  } => {
    const activeRunReplicant: ReplicantValueStore<ActiveRunDTO> = {
      value: { run: makeStartedRun(gameId, NOW_ISO).toSnapshot() },
    };
    const inner = new RunReplicantRepository(activeRunReplicant, NOOP_ERROR_REPORTER);
    const removeAllMock = vi.fn(() => inner.removeAll());
    const repo: RunRepository = {
      findByGameId: (id) => inner.findByGameId(id),
      save: (run) => inner.save(run),
      remove: (id) => inner.remove(id),
      removeAll: removeAllMock,
    };
    return { repo, removeAllMock, activeRunReplicant };
  };

  it('replace mode: 走行中 Run を removeAll で破棄する(同じ game を再取込しても旧計測が新 current に持ち越されない)', () => {
    const games = [makeGame('s1')];
    const catalogRepo = catalogRepoFromGames(games);
    const liveRepo = emptyLiveScheduleRepo();
    const { repo, removeAllMock, activeRunReplicant } =
      runRepoHoldingStartedRun('s1');

    const ok1 = reconcileImportedSchedule(
      liveRepo,
      catalogRepo,
      repo,
      'replace',
      [{ gameId: 's1', scheduledTime: '2026-06-23T10:00:00.000Z' }],
      [],
      [],
    );

    expect(ok1).toBe(true);
    expect(removeAllMock).toHaveBeenCalledTimes(1);
    expect(activeRunReplicant.value?.run).toBeNull();
    expect(liveRepo.saveMock).toHaveBeenCalledTimes(1);
  });

  it('replace mode: removeAll 失敗時は save せず false を返す(best-effort)', () => {
    const catalogRepo = catalogRepoFromGames([makeGame('s1')]);
    const liveRepo = emptyLiveScheduleRepo();
    const failing: RunRepository = {
      findByGameId: () => ok(undefined),
      save: vi.fn(() => ok(undefined)),
      remove: () => ok(undefined),
      removeAll: () => err(appError('EXTERNAL', 'replicant 断')),
    };

    const ok1 = reconcileImportedSchedule(
      liveRepo,
      catalogRepo,
      failing,
      'replace',
      [{ gameId: 's1', scheduledTime: '2026-06-23T10:00:00.000Z' }],
      [],
      [],
    );

    expect(ok1).toBe(false);
    expect(liveRepo.saveMock).not.toHaveBeenCalled();
  });

  it('diff mode: Run は破棄されない(既存の進行状態と計測を維持する契約)', () => {
    const catalogRepo = catalogRepoFromGames([makeGame('s1')]);
    const liveRepo = emptyLiveScheduleRepo();
    const { repo, removeAllMock, activeRunReplicant } =
      runRepoHoldingStartedRun('s1');

    const ok1 = reconcileImportedSchedule(
      liveRepo,
      catalogRepo,
      repo,
      'diff',
      [{ gameId: 's1', scheduledTime: '2026-06-23T10:00:00.000Z' }],
      [],
      [],
    );

    expect(ok1).toBe(true);
    expect(removeAllMock).not.toHaveBeenCalled();
    expect(activeRunReplicant.value?.run?.gameId).toBe('s1');
    expect(activeRunReplicant.value?.run?.anchor?.actualStartTime).toBe(
      NOW_ISO,
    );
  });

  it('replace mode 後の ensureCurrentRun: 新 current に anchor 無し・全走者 notStarted の fresh Run が生成される', () => {
    const games = [makeGame('s1'), makeGame('s2')];
    const catalogRepo = catalogRepoFromGames(games);
    const liveScheduleReplicant: ReplicantValueStore<LiveScheduleDTO> = {
      value: undefined,
    };
    const liveRepo = new LiveScheduleReplicantRepository(liveScheduleReplicant, NOOP_ERROR_REPORTER);
    const { repo, activeRunReplicant } = runRepoHoldingStartedRun('s1');

    const initialized = reconcileImportedSchedule(
      liveRepo,
      catalogRepo,
      repo,
      'replace',
      [
        { gameId: 's1', scheduledTime: '2026-06-23T10:00:00.000Z' },
        { gameId: 's2', scheduledTime: '2026-06-23T12:00:00.000Z' },
      ],
      [],
      [],
    );
    const loaded = liveRepo.load();
    if (!isOk(loaded)) throw new Error('テスト前提崩れ');
    const ensured = ensureRunForCurrent(loaded.data, repo, catalogRepo);

    expect(initialized).toBe(true);
    expect(isOk(ensured)).toBe(true);
    const run = activeRunReplicant.value?.run;
    expect(run?.gameId).toBe('s1');
    expect(run?.anchor).toBeUndefined();
    if (run == null) throw new Error('unreachable');
    expect(computeTimerStatus(run)).toBe('notStarted');
    expect(run.runnerStates.every((rs) => rs.status === 'notStarted')).toBe(
      true,
    );
  });
});
