
import { describe, expect, it, vi } from 'vitest';


import { MoveToGameUseCase } from '@/application/move-to-game-use-case';
import type { CreateGameParams } from '@/domain/game/game';
import { Game } from '@/domain/game/game';
import { GameCatalog } from '@/domain/game/game-catalog';
import type { GameId } from '@/domain/game/game-id';
import { createGameId } from '@/domain/game/game-id';
import { createPerformerId } from '@/domain/performer/performer-id';
import type {
  LiveScheduleDTO,
} from '@/domain/progress/live-schedule';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { RunDTO } from '@/domain/run/run';
import { computeTimerStatus, Run } from '@/domain/run/run';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isOk, ok } from '@/domain/shared/result';

type MoveToGameInput =
  Parameters<MoveToGameUseCase['execute']>[0];

type CreateLiveScheduleParams =
  Parameters<typeof LiveSchedule.create>[0];

// 検証済み LiveSchedule を組み立てる最小ヘルパ。前提崩れは即停止して原因を局所化する。
const makeSchedule = (params: CreateLiveScheduleParams): LiveSchedule => {
  const created = LiveSchedule.create(params);
  if (!isOk(created)) throw new Error('テスト前提崩れ: LiveSchedule.create 失敗');
  return created.data;
};

// 指定 mainTimer.status を持つ Run を DTO 経由で構築する(走者は完走未確定で1人)。
// status='notStarted' のときは anchor を持たない(未開始 Run)。それ以外は anchor 付きで構築する。
const makeRunWith = (params: {
  readonly gameId: string;
  readonly status: 'notStarted' | 'running' | 'paused' | 'finished';
}): Run => {
  const anchorIso = '2026-06-21T11:00:00.000Z';
  const dto: RunDTO =
    params.status === 'notStarted'
      ? {
          gameId: params.gameId,
          correctionOffsetSeconds: 0,
          runnerStates: [
            {
              performerId: `${params.gameId}-p1`,
              status: 'notStarted',
              pausedAccumulationSeconds: 0,
            },
          ],
        }
      : {
          gameId: params.gameId,
          anchor: {
            actualStartTime: anchorIso,
          },
          correctionOffsetSeconds: 0,
          runnerStates: [
            {
              performerId: `${params.gameId}-p1`,
              status: params.status,
              pausedAccumulationSeconds: 0,
              ...(params.status === 'finished'
                ? { finishTimeSeconds: 60 }
                : {}),
              ...(params.status === 'paused'
                ? { lastPausedAt: anchorIso }
                : {}),
            },
          ],
        };
  const result = Run.reconstruct(dto);
  if (!isOk(result)) throw new Error('テスト前提崩れ: Run.reconstruct 失敗');
  return result.data;
};

// load/save をモックする最小 LiveScheduleRepository。
type ScheduleSaveMock = ReturnType<
  typeof vi.fn<(schedule: LiveSchedule) => Result<void, AppError>>
>;
type MockScheduleRepository = LiveScheduleRepository & {
  readonly saveMock: ScheduleSaveMock;
};
const mockScheduleRepository = (
  loadResult: Result<LiveSchedule, AppError>,
  saveResult: Result<void, AppError> = ok(undefined),
): MockScheduleRepository => {
  const saveMock: ScheduleSaveMock = vi.fn(() => saveResult);
  return {
    load: () => loadResult,
    save: saveMock,
    saveMock,
  };
};

// 進行 Run リポジトリを模す mock。find/save/remove を観察できるよう全 mock を露出する。
type FindMock = ReturnType<
  typeof vi.fn<(gameId: GameId) => Result<Run | undefined, AppError>>
>;
type RunSaveMock = ReturnType<typeof vi.fn<RunRepository['save']>>;
type RemoveMock = ReturnType<typeof vi.fn<RunRepository['remove']>>;
type MockRunRepository = RunRepository & {
  readonly findMock: FindMock;
  readonly saveMock: RunSaveMock;
  readonly removeMock: RemoveMock;
};
const mockRunRepository = (
  findResult: Result<Run | undefined, AppError>,
  options: {
    readonly saveResult?: Result<void, AppError>;
    readonly removeResult?: Result<void, AppError>;
  } = {},
): MockRunRepository => {
  const findMock: FindMock = vi.fn(() => findResult);
  const saveMock: RunSaveMock = vi.fn(() => options.saveResult ?? ok(undefined));
  const removeMock: RemoveMock = vi.fn(
    () => options.removeResult ?? ok(undefined),
  );
  return {
    findByGameId: findMock,
    save: saveMock,
    remove: removeMock,
    removeAll: () => ok(undefined),
    findMock,
    saveMock,
    removeMock,
  };
};

// 検証済み Game を組み立てる最小ヘルパ(Run 自動生成のため runner 1 人持つ)。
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

// save に最後に渡された LiveSchedule の DTO 投影を取得する(状態検証用)。
const lastSavedSnapshot = (
  repo: MockScheduleRepository,
): LiveScheduleDTO | undefined => {
  const calls = repo.saveMock.mock.calls;
  const lastCall = calls[calls.length - 1];
  return lastCall === undefined ? undefined : lastCall[0].toSnapshot();
};

// openProgress 済み (notStarted + runnerFinishes 初期化済) の Run を構築するヘルパ。
const openedRun = (gameId: string, runners: readonly string[]): Run => {
  const gameIdResult = createGameId(gameId);
  if (!isOk(gameIdResult)) throw new Error('テスト前提崩れ: GameId');
  const performerIdResults = runners.map((id) => createPerformerId(id));
  const performerIds = performerIdResults.flatMap((r) =>
    isOk(r) ? [r.data] : [],
  );
  const opened = Run.create(gameIdResult.data, performerIds);
  if (!isOk(opened)) throw new Error('テスト前提崩れ: Run.create 失敗');
  return opened.data;
};

describe('MoveToGameUseCase', () => {
  describe('execute(正常系)', () => {
    it('現在不在(待機)から指定 gameId を現在へ昇格できる(計測状態は問わない)', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'scheduled' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(ok(undefined));
      const input: MoveToGameInput = { gameId: 'g2' };

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      const saved = lastSavedSnapshot(scheduleRepo);
      expect(saved?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g1', 'scheduled'],
        ['g2', 'current'],
      ]);
    });

    it('旧現在の Run が未開始(notStarted)なら任意移動でき、旧現在は予定へ戻る', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
          { gameId: 'g3', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(
        ok(makeRunWith({ gameId: 'g1', status: 'notStarted' })),
      );
      const input: MoveToGameInput = { gameId: 'g3' };

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
          makeGame('g3'),
        ]),
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      const saved = lastSavedSnapshot(scheduleRepo);
      expect(saved?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g1', 'scheduled'],
        ['g2', 'scheduled'],
        ['g3', 'current'],
      ]);
    });

    it('旧現在の Run が停止(stopped)なら任意移動できる(計測終了済みのため再開不要)', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(
        ok(makeRunWith({ gameId: 'g1', status: 'finished' })),
      );
      const input: MoveToGameInput = { gameId: 'g2' };

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      expect(lastSavedSnapshot(scheduleRepo)?.entries.map((e) => e.status)).toEqual([
        'scheduled',
        'current',
      ]);
    });

    it('現在の Run が存在しない(未生成)なら計測中とみなさず任意移動できる', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      // Run 未生成(start 前等)は undefined を返す検索結果として扱う。
      const runRepo = mockRunRepository(ok(undefined));
      const input: MoveToGameInput = { gameId: 'g2' };

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      expect(lastSavedSnapshot(scheduleRepo)?.entries.map((e) => e.status)).toEqual([
        'scheduled',
        'current',
      ]);
    });

    it('既に現在のゲームへの移動は計測中でも冪等に成功し save は元の状態と同等で呼ばれる', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      // 旧現在の Run が計測中でも、移動先=現在と同一ならガード対象外(LiveSchedule.moveTo 内で冪等)。
      const runRepo = mockRunRepository(
        ok(makeRunWith({ gameId: 'g1', status: 'running' })),
      );
      const input: MoveToGameInput = { gameId: 'g1' };

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      expect(scheduleRepo.saveMock).toHaveBeenCalledTimes(1);
      // 状態は変化しない(g1 が現在のまま)。
      expect(lastSavedSnapshot(scheduleRepo)?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g1', 'current'],
        ['g2', 'scheduled'],
      ]);
    });
  });

  describe('execute(Run lifecycle: 旧 Run 削除 + 新 current 用 Run 自動生成)', () => {
    it('旧現在の Run を runRepository.remove で削除する(任意移動で current 切替時)', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(
        ok(makeRunWith({ gameId: 'g1', status: 'notStarted' })),
      );

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      await useCase.execute({ gameId: 'g2' });

      expect(runRepo.removeMock).toHaveBeenCalledTimes(1);
      const removedArg = runRepo.removeMock.mock.calls[0]?.[0];
      expect(removedArg).toBe('g1');
    });

    it('新 current(移動先)用の Run を自動生成し openProgress で走者初期化する(タイマー起動は含まない)', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      // Run リポジトリは g1 (旧現在・notStarted) のみ持ち、新 current g2 は未生成。
      // 実 RunReplicantRepository は findByGameId に応じて Run を返すため、テストモックも gameId 連動で動かす。
      const runRepo: MockRunRepository = ((): MockRunRepository => {
        const g1Run = makeRunWith({ gameId: 'g1', status: 'notStarted' });
        const findMock: FindMock = vi.fn(
          (gameId: GameId): Result<Run | undefined, AppError> =>
            ok(gameId === 'g1' ? g1Run : undefined),
        );
        const saveMock: RunSaveMock = vi.fn(() => ok(undefined));
        const removeMock: RemoveMock = vi.fn(() => ok(undefined));
        return {
          findByGameId: findMock,
          save: saveMock,
          remove: removeMock,
          removeAll: () => ok(undefined),
          findMock,
          saveMock,
          removeMock,
        };
      })();

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2', {
            performers: [
              { id: 'g2-p1', displayName: 'R1', role: 'runner' },
              { id: 'g2-com', displayName: 'C', role: 'commentator' },
            ],
          }),
        ]),
      });
      await useCase.execute({ gameId: 'g2' });

      expect(runRepo.saveMock).toHaveBeenCalledTimes(1);
      const savedRun = runRepo.saveMock.mock.calls[0]?.[0]?.toSnapshot();
      expect(savedRun?.gameId).toBe('g2');
      // タイマー自動起動は含まない (anchor 未生成・MainTimer は notStarted)。
      expect(savedRun?.anchor).toBeUndefined();
      expect(computeTimerStatus(savedRun ?? { runnerStates: [] })).toBe('notStarted');
      // runner role のみ初期化(commentator は除外)。
      expect(savedRun?.runnerStates.map((rf) => rf.performerId)).toEqual([
        'g2-p1',
      ]);
    });

    it('既に現在の gameId への moveTo(冪等経路)では Run lifecycle に触れない(Run 状態を保護)', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      // 旧現在の Run は running 状態(再生成すれば計測中の進捗が破壊される)。
      const runRepo = mockRunRepository(
        ok(makeRunWith({ gameId: 'g1', status: 'running' })),
      );

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      await useCase.execute({ gameId: 'g1' });

      // 同一 entry のため remove も Run.save も呼ばない(Run 状態を保護)。
      expect(runRepo.removeMock).not.toHaveBeenCalled();
      expect(runRepo.saveMock).not.toHaveBeenCalled();
    });

    it('現在不在(待機)から任意移動で初めて current を立てる経路: 削除はスキップ・新 Run は自動生成する', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'scheduled' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(ok(undefined));

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      await useCase.execute({ gameId: 'g2' });

      // 旧現在不在のため remove は呼ばない(冪等)。
      expect(runRepo.removeMock).not.toHaveBeenCalled();
      expect(runRepo.saveMock).toHaveBeenCalledTimes(1);
      const savedRun = runRepo.saveMock.mock.calls[0]?.[0]?.toSnapshot();
      expect(savedRun?.gameId).toBe('g2');
    });

    it('新 current 用 Run が既に openProgress 済みなら自動生成を skip する(冪等・Run.save には触れない)', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo: MockRunRepository = ((): MockRunRepository => {
        const callMap = new Map<string, Run | undefined>([
          ['g1', makeRunWith({ gameId: 'g1', status: 'notStarted' })],
          ['g2', openedRun('g2', ['g2-p1'])],
        ]);
        const findMock: FindMock = vi.fn(
          (gameId: GameId): Result<Run | undefined, AppError> =>
            ok(callMap.get(gameId)),
        );
        const saveMock: RunSaveMock = vi.fn(() => ok(undefined));
        const removeMock: RemoveMock = vi.fn(() => ok(undefined));
        return {
          findByGameId: findMock,
          save: saveMock,
          remove: removeMock,
          removeAll: () => ok(undefined),
          findMock,
          saveMock,
          removeMock,
        };
      })();

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute({ gameId: 'g2' });

      expect(isOk(result)).toBe(true);
      expect(runRepo.removeMock).toHaveBeenCalledTimes(1);
      expect(runRepo.saveMock).not.toHaveBeenCalled();
    });

    it('新 current の Game が GameCatalog に無いときは Run 自動生成を no-op に倒す(操作全体は ok)', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(
        ok(makeRunWith({ gameId: 'g1', status: 'notStarted' })),
      );

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([makeGame('g1')]),
      });

      const result = await useCase.execute({ gameId: 'g2' });

      expect(isOk(result)).toBe(true);
      // catalog に g2 が無いため Run.save には触れない。
      expect(runRepo.saveMock).not.toHaveBeenCalled();
    });

    it('runRepository.remove 失敗(EXTERNAL)は Result.error を伝播し schedule.save には触れない', async () => {
      const removeErr = appError('EXTERNAL', 'Replicant 削除失敗');
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(
        ok(makeRunWith({ gameId: 'g1', status: 'notStarted' })),
        { removeResult: err(removeErr) },
      );

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute({ gameId: 'g2' });

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(removeErr);
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });
  });

  describe('execute(active=1 不変条件維持: 旧 closing→finished 強制昇格)', () => {
    // 旧進行ゲームの枠継続(closing)を残したまま moveTo すると、移動先 current と並存して
    // active=2 になり配信枠の単一占有制約を破る。LiveSchedule 内の枠切替で構造的に防ぐ。
    const anchorIso = '2026-06-21T10:00:00.000Z';

    it('旧 closing を保ったまま任意ゲームへ moveTo すると、旧 closing は finished に強制昇格し移動先 current が 1 件だけ立つ', async () => {
      const schedule = makeSchedule({
        entries: [
          {
            gameId: 'g1',
            status: 'closing',
            actualStartTime: anchorIso,
            finalElapsedSeconds: 25 * 60,
          },
          { gameId: 'g2', status: 'scheduled' },
          { gameId: 'g3', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(ok(undefined));

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
          makeGame('g3'),
        ]),
      });
      const result = await useCase.execute({ gameId: 'g3' });

      expect(isOk(result)).toBe(true);
      const saved = lastSavedSnapshot(scheduleRepo);
      expect(saved?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g1', 'finished'],
        ['g2', 'scheduled'],
        ['g3', 'current'],
      ]);
      // 旧 closing の吸収値は finished に持ち越し。
      expect(saved?.entries[0]?.actualStartTime).toBe(anchorIso);
      expect(saved?.entries[0]?.finalElapsedSeconds).toBe(25 * 60);
      // 永続化された schedule は active=1 不変条件を満たす。
      const restored = LiveSchedule.reconstruct(saved ?? { entries: [] });
      expect(isOk(restored)).toBe(true);
    });
  });

  describe('execute(計測中ガード)', () => {
    it('旧現在の Run が計測中(running)なら CONFLICT で拒否し save には触れない', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(
        ok(makeRunWith({ gameId: 'g1', status: 'running' })),
      );
      const input: MoveToGameInput = { gameId: 'g2' };

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('CONFLICT');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
      // CONFLICT 経路では Run lifecycle にも到達しない(旧 Run remove も呼ばない)。
      expect(runRepo.removeMock).not.toHaveBeenCalled();
    });

    it('旧現在の Run が一時停止(paused)なら CONFLICT で拒否する(operator に stop/reset を求める)', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(
        ok(makeRunWith({ gameId: 'g1', status: 'paused' })),
      );
      const input: MoveToGameInput = { gameId: 'g2' };

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('CONFLICT');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });
  });

  describe('execute(NOT_FOUND/VALIDATION 系)', () => {
    it('指定 gameId がスケジュールに存在しない場合は NOT_FOUND を返し save には触れない', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(
        ok(makeRunWith({ gameId: 'g1', status: 'notStarted' })),
      );
      const input: MoveToGameInput = { gameId: 'unknown-game' };

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('NOT_FOUND');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('入力 gameId が空文字なら VALIDATION を返し load にも到達しない(VO 境界の早期失敗)', async () => {
      const loadMock = vi.fn(
        (): Result<LiveSchedule, AppError> =>
          ok(makeSchedule({ entries: [{ gameId: 'g1', status: 'scheduled' }] })),
      );
      const scheduleRepo: LiveScheduleRepository = {
        load: loadMock,
        save: vi.fn(() => ok(undefined)),
      };
      const runRepo = mockRunRepository(ok(undefined));
      const input: MoveToGameInput = { gameId: '' };

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([makeGame('g1')]),
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('VALIDATION');
      expect(loadMock).not.toHaveBeenCalled();
    });

    it('中止(cancelled)エントリへの任意移動は LiveSchedule.moveTo の不許可遷移で VALIDATION を伝播し save には触れない', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'cancelled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(
        ok(makeRunWith({ gameId: 'g1', status: 'notStarted' })),
      );
      const input: MoveToGameInput = { gameId: 'g2' };

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('VALIDATION');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });
  });

  describe('execute(Repository 失敗系)', () => {
    it('liveScheduleRepository.load 失敗は Result.error を伝播し save には触れない', async () => {
      const loadErr = appError('VALIDATION', '永続 LiveSchedule の再構成に失敗');
      const scheduleRepo = mockScheduleRepository(err(loadErr));
      const runRepo = mockRunRepository(ok(undefined));
      const input: MoveToGameInput = { gameId: 'g1' };

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([]),
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(loadErr);
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('runRepository.findByGameId 失敗(永続データ破損等)は Result.error を伝播し save には触れない', async () => {
      const findErr = appError('VALIDATION', '永続 Run の再構成に失敗');
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(err(findErr));
      const input: MoveToGameInput = { gameId: 'g2' };

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(findErr);
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('liveScheduleRepository.save 失敗は Result.error を伝播する', async () => {
      const saveErr = appError('EXTERNAL', 'Replicant 書込失敗');
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule), err(saveErr));
      const runRepo = mockRunRepository(
        ok(makeRunWith({ gameId: 'g1', status: 'notStarted' })),
      );
      const input: MoveToGameInput = { gameId: 'g2' };

      const useCase = new MoveToGameUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(saveErr);
    });
  });
});
