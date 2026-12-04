
import { describe, expect, it, vi } from 'vitest';

import { AdvanceFromClosingUseCase } from '@/application/advance-from-closing-use-case';
import type { CreateGameParams } from '@/domain/game/game';
import { Game } from '@/domain/game/game';
import { GameCatalog } from '@/domain/game/game-catalog';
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

type CreateLiveScheduleParams =
  Parameters<typeof LiveSchedule.create>[0];

const ANCHOR_ISO = '2026-06-21T10:00:00.000Z';

const makeSchedule = (params: CreateLiveScheduleParams): LiveSchedule => {
  const r = LiveSchedule.create(params);
  if (!isOk(r)) throw new Error('テスト前提崩れ: LiveSchedule.create 失敗');
  return r.data;
};

const closingWithNext = (gameId: string): LiveSchedule =>
  makeSchedule({
    entries: [
      {
        gameId,
        status: 'closing',
        actualStartTime: ANCHOR_ISO,
        finalElapsedSeconds: 60,
      },
      { gameId: `${gameId}-next`, status: 'scheduled' },
    ],
  });

// 検証済み Game を組み立てる最小ヘルパ。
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

type LoadMock = ReturnType<
  typeof vi.fn<() => Result<LiveSchedule, AppError>>
>;
type SaveMock = ReturnType<
  typeof vi.fn<(s: LiveSchedule) => Result<void, AppError>>
>;
type MockScheduleRepository = LiveScheduleRepository & {
  readonly loadMock: LoadMock;
  readonly saveMock: SaveMock;
};
const mockScheduleRepository = (
  loadResult: Result<LiveSchedule, AppError>,
  saveResult: Result<void, AppError> = ok(undefined),
): MockScheduleRepository => {
  const loadMock: LoadMock = vi.fn(() => loadResult);
  const saveMock: SaveMock = vi.fn(() => saveResult);
  return {
    load: loadMock,
    save: saveMock,
    loadMock,
    saveMock,
  };
};

type FindMock = ReturnType<
  typeof vi.fn<RunRepository['findByGameId']>
>;
type RunSaveMock = ReturnType<typeof vi.fn<RunRepository['save']>>;
type RemoveMock = ReturnType<typeof vi.fn<RunRepository['remove']>>;
type MockRunRepository = RunRepository & {
  readonly findMock: FindMock;
  readonly saveMock: RunSaveMock;
  readonly removeMock: RemoveMock;
};
const mockRunRepository = (
  findResult: Result<Run | undefined, AppError> = ok(undefined),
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

const lastSavedScheduleSnapshot = (
  repo: MockScheduleRepository,
): LiveScheduleDTO | undefined => {
  const calls = repo.saveMock.mock.calls;
  const lastCall = calls[calls.length - 1];
  return lastCall === undefined ? undefined : lastCall[0].toSnapshot();
};

const lastSavedRunSnapshot = (repo: MockRunRepository): RunDTO | undefined => {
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

describe('AdvanceFromClosingUseCase', () => {
  describe('正常系', () => {
    it('closing→finished + 次の予定先頭→current を 1 操作で発火し schedule を保存する', async () => {
      const scheduleRepo = mockScheduleRepository(ok(closingWithNext('g1')));
      const runRepo = mockRunRepository();
      const useCase = new AdvanceFromClosingUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g1-next'),
        ]),
      });
      const result = await useCase.execute({ gameId: 'g1' });

      expect(isOk(result)).toBe(true);
      expect(scheduleRepo.loadMock).toHaveBeenCalledTimes(1);
      expect(scheduleRepo.saveMock).toHaveBeenCalledTimes(1);
      const saved = lastSavedScheduleSnapshot(scheduleRepo);
      const g1 = saved?.entries.find((e) => e.gameId === 'g1');
      const g1Next = saved?.entries.find((e) => e.gameId === 'g1-next');
      expect(g1?.status).toBe('finished');
      // closing で取り込んだ吸収値は finished にそのまま持ち越し。
      expect(g1?.actualStartTime).toBe(ANCHOR_ISO);
      expect(g1?.finalElapsedSeconds).toBe(60);
      expect(g1Next?.status).toBe('current');
    });

    it('旧 Run(closing→finished の gameId)を runRepository.remove で削除する', async () => {
      const scheduleRepo = mockScheduleRepository(ok(closingWithNext('g1')));
      const runRepo = mockRunRepository();
      const useCase = new AdvanceFromClosingUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g1-next'),
        ]),
      });
      await useCase.execute({ gameId: 'g1' });

      expect(runRepo.removeMock).toHaveBeenCalledTimes(1);
      const removedArg = runRepo.removeMock.mock.calls[0]?.[0];
      expect(removedArg).toBe('g1');
    });

    it('新 current(次の予定先頭)用の Run を自動生成し openProgress で走者初期化する(タイマー起動は含まない)', async () => {
      const scheduleRepo = mockScheduleRepository(ok(closingWithNext('g1')));
      const runRepo = mockRunRepository();
      const useCase = new AdvanceFromClosingUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g1-next', {
            performers: [
              { id: 'g1-next-p1', displayName: 'R1', role: 'runner' },
              { id: 'g1-next-com', displayName: 'C', role: 'commentator' },
            ],
          }),
        ]),
      });

      const result = await useCase.execute({ gameId: 'g1' });

      expect(isOk(result)).toBe(true);
      expect(runRepo.saveMock).toHaveBeenCalledTimes(1);
      const savedRun = lastSavedRunSnapshot(runRepo);
      expect(savedRun?.gameId).toBe('g1-next');
      // タイマー自動起動は含まない (anchor 未生成・MainTimer は notStarted)。
      expect(savedRun?.anchor).toBeUndefined();
      expect(computeTimerStatus(savedRun ?? { runnerStates: [] })).toBe('notStarted');
      // runner role のみ初期化(commentator は除外)。
      expect(savedRun?.runnerStates.map((rf) => rf.performerId)).toEqual([
        'g1-next-p1',
      ]);
      expect(savedRun?.runnerStates.every((rs) => rs.status !== "finished" && rs.status !== "forfeit")).toBe(true);
    });

    it('次の予定先頭が存在しない(schedule 終端)場合は新 Run 自動生成をスキップする(旧 Run 削除のみ実行)', async () => {
      const scheduleRepo = mockScheduleRepository(
        ok(
          makeSchedule({
            entries: [
              {
                gameId: 'g1',
                status: 'closing',
                actualStartTime: ANCHOR_ISO,
                finalElapsedSeconds: 60,
              },
            ],
          }),
        ),
      );
      const runRepo = mockRunRepository();
      const useCase = new AdvanceFromClosingUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([makeGame('g1')]),
      });

      const result = await useCase.execute({ gameId: 'g1' });

      expect(isOk(result)).toBe(true);
      expect(runRepo.removeMock).toHaveBeenCalledTimes(1);
      expect(runRepo.saveMock).not.toHaveBeenCalled();
      // 最終 closing を advance した全終端(active=0・scheduled 皆無)はイベント終了状態として
      // 永続化され、reconstruct 往復で INVARIANT に落ちない(save→次 load での破損を防ぐ)。
      const saved = lastSavedScheduleSnapshot(scheduleRepo);
      expect(saved?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g1', 'finished'],
      ]);
      expect(isOk(LiveSchedule.reconstruct(saved ?? { entries: [] }))).toBe(
        true,
      );
    });

    it('新 current の Game が GameCatalog に無いときは Run 自動生成を no-op に倒す(操作全体は ok)', async () => {
      const scheduleRepo = mockScheduleRepository(ok(closingWithNext('g1')));
      const runRepo = mockRunRepository();
      const useCase = new AdvanceFromClosingUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([makeGame('g1')]),
      });

      const result = await useCase.execute({ gameId: 'g1' });

      expect(isOk(result)).toBe(true);
      expect(runRepo.saveMock).not.toHaveBeenCalled();
    });

    it('新 current の Run が既に openProgress 済み(runnerFinishes 初期化済み)なら自動生成を skip する(冪等)', async () => {
      const scheduleRepo = mockScheduleRepository(ok(closingWithNext('g1')));
      // 新 current g1-next に対して既に openProgress 済みの Run が存在するケース。
      const runRepo = mockRunRepository(ok(openedRun('g1-next', ['g1-next-p1'])));
      const useCase = new AdvanceFromClosingUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g1-next'),
        ]),
      });

      const result = await useCase.execute({ gameId: 'g1' });

      expect(isOk(result)).toBe(true);
      // 既に openProgress 済みなので save には触れない(再 open は CONFLICT を引かない冪等経路)。
      expect(runRepo.saveMock).not.toHaveBeenCalled();
    });
  });

  describe('NOT_FOUND 系', () => {
    it('対象 gameId が schedule に無ければ NOT_FOUND を返し save / remove には触れない', async () => {
      const scheduleRepo = mockScheduleRepository(ok(closingWithNext('g1')));
      const runRepo = mockRunRepository();
      const useCase = new AdvanceFromClosingUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([]),
      });
      const result = await useCase.execute({ gameId: 'zzz' });

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('NOT_FOUND');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
      expect(runRepo.removeMock).not.toHaveBeenCalled();
      expect(runRepo.saveMock).not.toHaveBeenCalled();
    });
  });

  describe('CONFLICT/VALIDATION 系', () => {
    it('closing 以外の entry に対する advance は VALIDATION を返す', async () => {
      const scheduleRepo = mockScheduleRepository(
        ok(
          makeSchedule({
            entries: [{ gameId: 'g1', status: 'current' }],
          }),
        ),
      );
      const runRepo = mockRunRepository();
      const useCase = new AdvanceFromClosingUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([]),
      });
      const result = await useCase.execute({ gameId: 'g1' });

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('VALIDATION');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('gameId が空文字なら VALIDATION を返し load にも到達しない', async () => {
      const scheduleRepo = mockScheduleRepository(ok(closingWithNext('g1')));
      const runRepo = mockRunRepository();
      const useCase = new AdvanceFromClosingUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([]),
      });
      const result = await useCase.execute({ gameId: '' });

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('VALIDATION');
      expect(scheduleRepo.loadMock).not.toHaveBeenCalled();
    });
  });

  describe('Repository 失敗系', () => {
    it('schedule load 失敗は Result.error を伝播し save / remove には触れない', async () => {
      const loadErr = appError('VALIDATION', '永続 LiveSchedule の再構成に失敗');
      const scheduleRepo = mockScheduleRepository(err(loadErr));
      const runRepo = mockRunRepository();
      const useCase = new AdvanceFromClosingUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([]),
      });
      const result = await useCase.execute({ gameId: 'g1' });

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(loadErr);
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
      expect(runRepo.removeMock).not.toHaveBeenCalled();
    });

    it('runRepository.remove 失敗(EXTERNAL)は Result.error を伝播し schedule.save には触れない', async () => {
      const removeErr = appError('EXTERNAL', 'Replicant 削除失敗');
      const scheduleRepo = mockScheduleRepository(ok(closingWithNext('g1')));
      const runRepo = mockRunRepository(ok(undefined), { removeResult: err(removeErr) });
      const useCase = new AdvanceFromClosingUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g1-next'),
        ]),
      });

      const result = await useCase.execute({ gameId: 'g1' });

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(removeErr);
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('runRepository.save 失敗(EXTERNAL)は Result.error を伝播し schedule.save には触れない', async () => {
      const saveErr = appError('EXTERNAL', 'Run の Replicant 書込に失敗');
      const scheduleRepo = mockScheduleRepository(ok(closingWithNext('g1')));
      const runRepo = mockRunRepository(ok(undefined), { saveResult: err(saveErr) });
      const useCase = new AdvanceFromClosingUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g1-next'),
        ]),
      });

      const result = await useCase.execute({ gameId: 'g1' });

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(saveErr);
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('schedule save 失敗は Result.error を伝播する', async () => {
      const saveErr = appError('EXTERNAL', 'Replicant 書込失敗');
      const scheduleRepo = mockScheduleRepository(
        ok(closingWithNext('g1')),
        err(saveErr),
      );
      const runRepo = mockRunRepository();
      const useCase = new AdvanceFromClosingUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g1-next'),
        ]),
      });
      const result = await useCase.execute({ gameId: 'g1' });

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(saveErr);
      expect(scheduleRepo.saveMock).toHaveBeenCalledTimes(1);
    });
  });
});
