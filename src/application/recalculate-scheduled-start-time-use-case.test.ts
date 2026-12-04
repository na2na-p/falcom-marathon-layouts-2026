
import { describe, expect, it, vi } from 'vitest';

import { RecalculateScheduledStartTimeUseCase } from '@/application/recalculate-scheduled-start-time-use-case';
import type { CreateGameParams } from '@/domain/game/game';
import { Game } from '@/domain/game/game';
import { GameCatalog } from '@/domain/game/game-catalog';
import type { GameId } from '@/domain/game/game-id';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { RunDTO } from '@/domain/run/run';
import { Run } from '@/domain/run/run';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isOk, ok } from '@/domain/shared/result';

type CreateLiveScheduleParams =
  Parameters<typeof LiveSchedule.create>[0];

// 検証済みの LiveSchedule を組み立てる最小ヘルパ。前提崩れは即停止して原因を局所化する。
const makeSchedule = (params: CreateLiveScheduleParams): LiveSchedule => {
  const result = LiveSchedule.create(params);
  if (!isOk(result)) {
    throw new Error(`テスト前提崩れ: LiveSchedule.create 失敗 ${result.error.message}`);
  }
  return result.data;
};

// 単走者の Game を生成する最小ヘルパ。EST と id のみ差替可能。
const makeGame = (
  id: string,
  overrides: Partial<CreateGameParams> = {},
): Game => {
  const result = Game.create({
    id,
    title: `Game ${id}`,
    estimateSeconds: 30 * 60,
    defaultPrepSeconds: 60,
    performers: [{ id: `${id}-p1`, displayName: 'Runner', role: 'runner' }],
    ...overrides,
  });
  if (!isOk(result)) {
    throw new Error(`テスト前提崩れ: Game.create 失敗 ${result.error.message}`);
  }
  return result.data;
};

// 検証済み Game 群から GameCatalog を組み立てる(前提が崩れたら即停止)。
const makeCatalog = (games: readonly Game[]): GameCatalog => {
  const result = GameCatalog.create(games);
  if (!isOk(result)) {
    throw new Error(`テスト前提崩れ: GameCatalog.create 失敗 ${result.error.message}`);
  }
  return result.data;
};

// 完了 Run(全走者確定)を DTO 経由で構築する。任意の actualStartTime を指定するため reconstruct を使う。
const buildFinishedRun = (params: {
  readonly gameId: string;
  readonly actualStartTime: string;
  readonly finishTimeSeconds: number;
}): Run => {
  const dto: RunDTO = {
    gameId: params.gameId,
    anchor: {
      actualStartTime: params.actualStartTime,
    },
    correctionOffsetSeconds: 0,
    runnerStates: [
      {
        performerId: `${params.gameId}-p1`,
        status: 'finished',
        pausedAccumulationSeconds: 0,
        finishTimeSeconds: params.finishTimeSeconds,
      },
    ],
  };
  const result = Run.reconstruct(dto);
  if (!isOk(result)) throw new Error('テスト前提崩れ: Run.reconstruct 失敗');
  return result.data;
};

// 走行中 Run(アンカーありかつ計測中)を DTO 経由で構築する。
const buildRunningRun = (params: {
  readonly gameId: string;
  readonly actualStartTime: string;
}): Run => {
  const dto: RunDTO = {
    gameId: params.gameId,
    anchor: {
      actualStartTime: params.actualStartTime,
    },
    correctionOffsetSeconds: 0,
    runnerStates: [
      {
        performerId: `${params.gameId}-p1`,
        status: 'running',
        pausedAccumulationSeconds: 0,
      },
    ],
  };
  const result = Run.reconstruct(dto);
  if (!isOk(result)) throw new Error('テスト前提崩れ: Run.reconstruct 失敗');
  return result.data;
};

// LiveScheduleRepository のモック。load 戻り値と save の観察を担う。
type ScheduleSaveMock = ReturnType<
  typeof vi.fn<(schedule: LiveSchedule) => Result<void, AppError>>
>;
type ScheduleLoadMock = ReturnType<
  typeof vi.fn<() => Result<LiveSchedule, AppError>>
>;
type MockScheduleRepository = LiveScheduleRepository & {
  readonly saveMock: ScheduleSaveMock;
  readonly loadMock: ScheduleLoadMock;
};
const mockScheduleRepository = (
  loadResult: Result<LiveSchedule, AppError>,
  saveResult: Result<void, AppError> = ok(undefined),
): MockScheduleRepository => {
  const loadMock: ScheduleLoadMock = vi.fn(() => loadResult);
  const saveMock: ScheduleSaveMock = vi.fn(() => saveResult);
  return {
    load: loadMock,
    save: saveMock,
    loadMock,
    saveMock,
  };
};

// 最後に save に渡された LiveSchedule(DTO 投影)を取り出す。
const lastSavedSchedule = (
  repo: MockScheduleRepository,
): LiveSchedule | undefined => {
  const calls = repo.saveMock.mock.calls;
  const lastCall = calls[calls.length - 1];
  return lastCall === undefined ? undefined : lastCall[0];
};

// RunRepository のモック。findByGameId は GameId 別の Result map で応答する。
type FindMock = ReturnType<
  typeof vi.fn<(gameId: GameId) => Result<Run | undefined, AppError>>
>;
type MockRunRepository = RunRepository & {
  readonly findMock: FindMock;
};
const mockRunRepository = (
  responder: (gameId: GameId) => Result<Run | undefined, AppError>,
): MockRunRepository => {
  const findMock: FindMock = vi.fn(responder);
  return {
    findByGameId: findMock,
    save: vi.fn(() => ok(undefined)),
    remove: () => ok(undefined),
    removeAll: () => ok(undefined),
    findMock,
  };
};

// GameCatalogRepository のモック。load の戻り値のみ可変。save は本 UseCase 未使用。
type CatalogSaveMock = ReturnType<
  typeof vi.fn<(catalog: GameCatalog) => Result<void, AppError>>
>;
type CatalogLoadMock = ReturnType<
  typeof vi.fn<() => Result<GameCatalog, AppError>>
>;
type MockCatalogRepository = GameCatalogRepository & {
  readonly saveMock: CatalogSaveMock;
  readonly loadMock: CatalogLoadMock;
};
const mockCatalogRepository = (
  loadResult: Result<GameCatalog, AppError>,
): MockCatalogRepository => {
  const loadMock: CatalogLoadMock = vi.fn(() => loadResult);
  const saveMock: CatalogSaveMock = vi.fn(() => ok(undefined));
  return {
    load: loadMock,
    save: saveMock,
    loadMock,
    saveMock,
  };
};

// gameId → Run の map を関数 responder へ畳む。未登録は ok(undefined) を返す(検索結果不在は失敗ではない)。
const respondFromMap = (runs: readonly Run[]) => {
  const map = new Map<string, Run>(runs.map((run) => [run.gameId, run]));
  return (gameId: GameId): Result<Run | undefined, AppError> =>
    ok(map.get(gameId));
};

// 既定の基準時刻。current の slip 判定が安定するよう、anchor+EST より少し前を採る。
const NOW_ISO = '2026-06-21T11:00:00.000Z';

describe('RecalculateScheduledStartTimeUseCase', () => {
  describe('execute', () => {
    it('状態別 seed(finished/current/override/scheduled/cancelled)を反映して save し warnings なしで完了する', async () => {
      // g1 finished: 吸収済み completedAt=10:25 が prev seed
      // g2 current: anchor 10:45 + EST 30分 → 期待完了 11:15(now=11:00 のため slip 無し)
      // g3 override: 上書き値 11:30 を scheduledStartTime に反映、後続 seed = 11:30 + EST 30分 = 12:00
      // g4 scheduled: prev(12:00) + g4 自身の prep(600s) = 12:10
      // g5 cancelled: 計算対象外で scheduledStartTime 維持
      const schedule = makeSchedule({
        entries: [
          {
            gameId: 'g1',
            status: 'finished',
            scheduledStartTime: '2026-06-21T10:00:00.000Z',
            actualStartTime: '2026-06-21T10:00:00.000Z',
            completedAt: '2026-06-21T10:25:00.000Z',
            prepTimeSeconds: 600,
            runnerResults: [
              { performerId: 'g1-p1', finishTimeSeconds: 25 * 60 },
            ],
          },
          {
            gameId: 'g2',
            status: 'current',
            scheduledStartTime: '2026-06-21T10:35:00.000Z',
            prepTimeSeconds: 300,
          },
          {
            gameId: 'g3',
            status: 'scheduled',
            scheduledStartTime: '2026-06-21T11:30:00.000Z',
            overrideScheduledTime: '2026-06-21T11:30:00.000Z',
            prepTimeSeconds: 600,
          },
          {
            gameId: 'g4',
            status: 'scheduled',
            scheduledStartTime: '2026-06-21T12:00:00.000Z',
            prepTimeSeconds: 600,
          },
          {
            gameId: 'g5',
            status: 'cancelled',
            scheduledStartTime: '2026-06-21T13:00:00.000Z',
          },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runs = [
        buildFinishedRun({
          gameId: 'g1',
          actualStartTime: '2026-06-21T10:00:00.000Z',
          finishTimeSeconds: 25 * 60,
        }),
        buildRunningRun({
          gameId: 'g2',
          actualStartTime: '2026-06-21T10:45:00.000Z',
        }),
      ];
      const runRepo = mockRunRepository(respondFromMap(runs));
      const catalogRepo = mockCatalogRepository(
        ok(makeCatalog([makeGame('g1'), makeGame('g2'), makeGame('g3'), makeGame('g4'), makeGame('g5')])),
      );

      const useCase = new RecalculateScheduledStartTimeUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute({ now: NOW_ISO });

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.warnings).toEqual([]);

      // save に渡された LiveSchedule の各エントリ確認。
      expect(scheduleRepo.saveMock).toHaveBeenCalledTimes(1);
      const saved = lastSavedSchedule(scheduleRepo);
      expect(saved).toBeDefined();
      if (saved === undefined) return;
      const entries = saved.toSnapshot().entries;
      // finished/current/cancelled は scheduledStartTime 維持。override は上書き値で反映。
      expect(entries[0]?.scheduledStartTime).toBe('2026-06-21T10:00:00.000Z');
      expect(entries[1]?.scheduledStartTime).toBe('2026-06-21T10:35:00.000Z');
      expect(entries[2]?.scheduledStartTime).toBe('2026-06-21T11:30:00.000Z');
      // g4 = 12:00 + 600 秒 = 12:10
      expect(entries[3]?.scheduledStartTime).toBe('2026-06-21T12:10:00.000Z');
      expect(entries[4]?.scheduledStartTime).toBe('2026-06-21T13:00:00.000Z');
    });

    it('完了ゲームがカタログに無くても完了時刻から後続を再計算して保存する', async () => {
      const schedule = makeSchedule({
        entries: [
          {
            gameId: 'g-target',
            status: 'finished',
            scheduledStartTime: '2026-06-21T10:00:00.000Z',
            actualStartTime: '2026-06-21T10:00:00.000Z',
            completedAt: '2026-06-21T10:25:00.000Z',
            prepTimeSeconds: 600,
            runnerResults: [
              { performerId: 'g-target-p1', finishTimeSeconds: 25 * 60 },
            ],
          },
          {
            gameId: 'g-next',
            status: 'scheduled',
            scheduledStartTime: '2026-06-21T12:00:00.000Z',
            prepTimeSeconds: 600,
          },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runs = [
        buildFinishedRun({
          gameId: 'g-target',
          actualStartTime: '2026-06-21T10:00:00.000Z',
          finishTimeSeconds: 25 * 60,
        }),
      ];
      const runRepo = mockRunRepository(respondFromMap(runs));
      const catalogRepo = mockCatalogRepository(
        ok(makeCatalog([makeGame('g-next')])),
      );

      const useCase = new RecalculateScheduledStartTimeUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute({ now: NOW_ISO });

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.warnings).toEqual([]);
      expect(scheduleRepo.saveMock.mock.calls[0]?.[0].toSnapshot().entries[1]?.scheduledStartTime)
        .toBe('2026-06-21T10:35:00.000Z');

      expect(scheduleRepo.saveMock).toHaveBeenCalledTimes(1);
    });

    it('scheduled エントリで Game.EST 欠落のとき warnings を積み save も成功する', async () => {
      // 先頭が scheduled で EST 欠落 → warning は積まれるが chain 先頭のため scheduledStartTime は維持。
      const schedule = makeSchedule({
        entries: [
          {
            gameId: 'g-missing',
            status: 'finished',
            scheduledStartTime: '2026-06-21T10:00:00.000Z',
            actualStartTime: '2026-06-21T10:00:00.000Z',
            completedAt: '2026-06-21T10:25:00.000Z',
            prepTimeSeconds: 600,
            runnerResults: [
              { performerId: 'g-missing-p1', finishTimeSeconds: 25 * 60 },
            ],
          },
          {
            gameId: 'g-next',
            status: 'scheduled',
            scheduledStartTime: '2026-06-21T10:35:00.000Z',
            prepTimeSeconds: 600,
          },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runs = [
        buildFinishedRun({
          gameId: 'g-missing',
          actualStartTime: '2026-06-21T10:00:00.000Z',
          finishTimeSeconds: 25 * 60,
        }),
      ];
      const runRepo = mockRunRepository(respondFromMap(runs));
      // g-next の Game が無い → processScheduled で warnings に warnMissingEst が積まれる。
      const catalogRepo = mockCatalogRepository(
        ok(makeCatalog([makeGame('g-missing')])),
      );

      const useCase = new RecalculateScheduledStartTimeUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute({ now: NOW_ISO });

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.warnings).toEqual([
        'ゲーム g-next の EST が取得できない',
      ]);
      expect(scheduleRepo.saveMock).toHaveBeenCalledTimes(1);
      // g-next の scheduledStartTime は維持される。
      const saved = lastSavedSchedule(scheduleRepo);
      if (saved === undefined) return;
      expect(saved.toSnapshot().entries[1]?.scheduledStartTime).toBe(
        '2026-06-21T10:35:00.000Z',
      );
    });

    it('now が ISO 8601 として不正なら VALIDATION を返し repository に触れない', async () => {
      const scheduleRepo = mockScheduleRepository(ok(makeSchedule({ entries: [] })));
      const runRepo = mockRunRepository(respondFromMap([]));
      const catalogRepo = mockCatalogRepository(ok(makeCatalog([])));

      const useCase = new RecalculateScheduledStartTimeUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute({ now: 'not-an-iso' });

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('VALIDATION');
      // load/save いずれも未呼出(now 失敗で短絡)。
      expect(scheduleRepo.loadMock).not.toHaveBeenCalled();
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
      expect(catalogRepo.loadMock).not.toHaveBeenCalled();
      expect(runRepo.findMock).not.toHaveBeenCalled();
    });

    it('LiveScheduleRepository.load が失敗したら catalog/run を触らず err を伝播する', async () => {
      const loadError = appError('EXTERNAL', 'Replicant 接続断');
      const scheduleRepo = mockScheduleRepository(err(loadError));
      const runRepo = mockRunRepository(respondFromMap([]));
      const catalogRepo = mockCatalogRepository(ok(makeCatalog([])));

      const useCase = new RecalculateScheduledStartTimeUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute({ now: NOW_ISO });

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toEqual(loadError);
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
      expect(catalogRepo.loadMock).not.toHaveBeenCalled();
      expect(runRepo.findMock).not.toHaveBeenCalled();
    });

    it('GameCatalogRepository.load が失敗したら save を呼ばず err を伝播する', async () => {
      const scheduleRepo = mockScheduleRepository(ok(makeSchedule({ entries: [] })));
      const runRepo = mockRunRepository(respondFromMap([]));
      const loadError = appError('EXTERNAL', 'カタログ Replicant 復元失敗');
      const catalogRepo = mockCatalogRepository(err(loadError));

      const useCase = new RecalculateScheduledStartTimeUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute({ now: NOW_ISO });

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toEqual(loadError);
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
      expect(runRepo.findMock).not.toHaveBeenCalled();
    });

    it('Run の取得失敗は EXTERNAL として伝播し save を呼ばない', async () => {
      const schedule = makeSchedule({
        entries: [
          {
            gameId: 'g1',
            status: 'current',
            scheduledStartTime: '2026-06-21T10:00:00.000Z',
            prepTimeSeconds: 300,
          },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const findError = appError('EXTERNAL', 'Run Replicant 復元失敗');
      const runRepo = mockRunRepository(() => err(findError));
      const catalogRepo = mockCatalogRepository(ok(makeCatalog([makeGame('g1')])));

      const useCase = new RecalculateScheduledStartTimeUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute({ now: NOW_ISO });

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toEqual(findError);
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('save が失敗したらその err を伝播する', async () => {
      const schedule = makeSchedule({
        entries: [
          {
            gameId: 'g1',
            status: 'scheduled',
            scheduledStartTime: '2026-06-21T10:00:00.000Z',
          },
        ],
      });
      const saveError = appError('EXTERNAL', 'Replicant 書込失敗');
      const scheduleRepo = mockScheduleRepository(ok(schedule), err(saveError));
      const runRepo = mockRunRepository(respondFromMap([]));
      const catalogRepo = mockCatalogRepository(ok(makeCatalog([makeGame('g1')])));

      const useCase = new RecalculateScheduledStartTimeUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute({ now: NOW_ISO });

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toEqual(saveError);
      expect(scheduleRepo.saveMock).toHaveBeenCalledTimes(1);
    });

    it('各 Repository を読みスケジュールを1回保存しカタログは保存しない', async () => {
      const schedule = makeSchedule({
        entries: [
          {
            gameId: 'g1',
            status: 'scheduled',
            scheduledStartTime: '2026-06-21T10:00:00.000Z',
          },
          {
            gameId: 'g2',
            status: 'scheduled',
            scheduledStartTime: '2026-06-21T10:30:00.000Z',
          },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(respondFromMap([]));
      const catalogRepo = mockCatalogRepository(
        ok(makeCatalog([makeGame('g1'), makeGame('g2')])),
      );

      const useCase = new RecalculateScheduledStartTimeUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute({ now: NOW_ISO });

      expect(isOk(result)).toBe(true);
      expect(scheduleRepo.loadMock).toHaveBeenCalledTimes(1);
      expect(scheduleRepo.saveMock).toHaveBeenCalledTimes(1);
      expect(catalogRepo.loadMock).toHaveBeenCalledTimes(1);
      expect(catalogRepo.saveMock).not.toHaveBeenCalled();
      expect(runRepo.findMock).toHaveBeenCalledTimes(2);
    });
  });
});
