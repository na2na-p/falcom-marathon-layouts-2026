
import { describe, expect, it, vi } from 'vitest';

import { AdvanceProgressUseCase } from '@/application/advance-progress-use-case';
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

describe('AdvanceProgressUseCase', () => {
  describe('execute(正常系)', () => {
    it('現在ありかつ次あり・旧現在の Run が停止(stopped)なら旧現在を予定へ戻し次の予定先頭を現在へ昇格する', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
          { gameId: 'g3', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(
        ok(makeRunWith({ gameId: 'g1', status: 'finished' })),
      );

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
          makeGame('g3'),
        ]),
      });
      const result = await useCase.execute();

      expect(isOk(result)).toBe(true);
      expect(scheduleRepo.saveMock).toHaveBeenCalledTimes(1);
      const saved = lastSavedSnapshot(scheduleRepo);
      expect(saved?.entries).toEqual([
        { gameId: 'g1', status: 'scheduled' },
        { gameId: 'g2', status: 'current' },
        { gameId: 'g3', status: 'scheduled' },
      ]);
    });

    it('現在ありかつ次あり・旧現在の Run が未開始(notStarted)なら同様に前進できる', async () => {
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

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute();

      expect(isOk(result)).toBe(true);
      expect(lastSavedSnapshot(scheduleRepo)?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g1', 'scheduled'],
        ['g2', 'current'],
      ]);
    });

    it('現在の Run が存在しない(未生成)なら計測中とみなさず前進できる', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(ok(undefined));

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute();

      expect(isOk(result)).toBe(true);
      expect(lastSavedSnapshot(scheduleRepo)?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g1', 'scheduled'],
        ['g2', 'current'],
      ]);
    });

    it('現在不在(待機)かつ次あり: Run への問い合わせを抑止し最初の予定が現在へ昇格する(現在は高々1)', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'scheduled' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(ok(undefined));

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute();

      expect(isOk(result)).toBe(true);
      // 現在エントリが無い場合は resolveMeasuring 由来の findByGameId は呼ばないが、
      // ensureRunForCurrent は新 current の Run を解決するため findByGameId を 1 回呼ぶ。
      expect(runRepo.findMock).toHaveBeenCalledTimes(1);
      expect(lastSavedSnapshot(scheduleRepo)?.entries).toEqual([
        { gameId: 'g1', status: 'current' },
        { gameId: 'g2', status: 'scheduled' },
      ]);
    });

    it('完了済みエントリは維持され、次の予定先頭が現在へ昇格する(連続前進)', async () => {
      const anchorIso = '2026-06-21T10:00:00.000Z';
      const schedule = makeSchedule({
        entries: [
          {
            gameId: 'g0',
            status: 'finished',
            actualStartTime: anchorIso,
          },
          { gameId: 'g1', status: 'scheduled' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(ok(undefined));

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g0'),
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute();

      expect(isOk(result)).toBe(true);
      const saved = lastSavedSnapshot(scheduleRepo);
      // g0(finished) は維持・g1 が現在へ昇格・g2 は予定のまま
      expect(saved?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g0', 'finished'],
        ['g1', 'current'],
        ['g2', 'scheduled'],
      ]);
    });

    it('次が無く現在のみ(最終ゲームで advance): 降格分を ensureCurrent が再昇格し current 据え置きの no-op になる', async () => {
      const schedule = makeSchedule({
        entries: [
          {
            gameId: 'g0',
            status: 'finished',
            actualStartTime: '2026-06-21T10:00:00.000Z',
          },
          { gameId: 'g1', status: 'current' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(
        ok(makeRunWith({ gameId: 'g1', status: 'finished' })),
      );

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g0'),
          makeGame('g1'),
        ]),
      });
      const result = await useCase.execute();

      expect(isOk(result)).toBe(true);
      const saved = lastSavedSnapshot(scheduleRepo);
      expect(saved?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g0', 'finished'],
        ['g1', 'current'],
      ]);
      // save 値が at-rest 不変条件を満たし reconstruct 往復で破損しない。
      expect(saved !== undefined && isOk(LiveSchedule.reconstruct(saved))).toBe(
        true,
      );
    });

    it('現在も次も無い(完了のみ)場合は no-op で save される(冪等保存)', async () => {
      const schedule = makeSchedule({
        entries: [
          {
            gameId: 'g0',
            status: 'finished',
            actualStartTime: '2026-06-21T10:00:00.000Z',
          },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(ok(undefined));

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([makeGame('g0')]),
      });
      const result = await useCase.execute();

      expect(isOk(result)).toBe(true);
      expect(scheduleRepo.saveMock).toHaveBeenCalledTimes(1);
      // 現在不在なので Run 問い合わせはしない。
      expect(runRepo.findMock).not.toHaveBeenCalled();
      const saved = lastSavedSnapshot(scheduleRepo);
      expect(saved?.entries).toEqual([
        {
          gameId: 'g0',
          status: 'finished',
          actualStartTime: '2026-06-21T10:00:00.000Z',
        },
      ]);
    });
  });

  describe('execute(Run lifecycle: 旧 Run 削除 + 新 current 用 Run 自動生成)', () => {
    it('旧現在の Run を runRepository.remove で削除する(current 切替時)', async () => {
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

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      await useCase.execute();

      expect(runRepo.removeMock).toHaveBeenCalledTimes(1);
      const removedArg = runRepo.removeMock.mock.calls[0]?.[0];
      expect(removedArg).toBe('g1');
    });

    it('新 current(次の予定先頭)用の Run を自動生成し openProgress で走者初期化する(タイマー起動は含まない)', async () => {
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

      const useCase = new AdvanceProgressUseCase({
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
      await useCase.execute();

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

    it('次が無く現在のみ(最終ゲームで advance): current 据え置きの no-op で旧 Run を保持する(削除も新規生成もしない)', async () => {
      const schedule = makeSchedule({
        entries: [{ gameId: 'g1', status: 'current' }],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(
        ok(makeRunWith({ gameId: 'g1', status: 'notStarted' })),
      );

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([makeGame('g1')]),
      });
      await useCase.execute();

      // current が g1 のまま据え置かれる(切替なし)ため旧 Run 削除も新 Run 生成も行わない。
      expect(runRepo.removeMock).not.toHaveBeenCalled();
      expect(runRepo.saveMock).not.toHaveBeenCalled();
    });

    it('現在不在(待機)から次の予定先頭を昇格させる経路: 削除はスキップ・新 Run は自動生成する', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'scheduled' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const runRepo = mockRunRepository(ok(undefined));

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      await useCase.execute();

      // 旧現在不在のため remove は呼ばない(冪等)。
      expect(runRepo.removeMock).not.toHaveBeenCalled();
      expect(runRepo.saveMock).toHaveBeenCalledTimes(1);
      const savedRun = runRepo.saveMock.mock.calls[0]?.[0]?.toSnapshot();
      expect(savedRun?.gameId).toBe('g1');
    });

    it('新 current 用 Run が既に openProgress 済みなら自動生成を skip する(冪等・save には触れない)', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      // 旧現在 g1 の Run を返す(notStarted)→ g2 の Run 解決時にも同じ stub が走るが、その時は
      // findByGameId 呼出回数が増えるだけ(本テストは Run.save 抑止のみ確認する)。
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

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute();

      expect(isOk(result)).toBe(true);
      expect(runRepo.removeMock).toHaveBeenCalledTimes(1);
      // 既に openProgress 済みなので save には触れない(冪等)。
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

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([makeGame('g1')]),
      });

      const result = await useCase.execute();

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

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute();

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(removeErr);
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });
  });

  describe('execute(active=1 不変条件維持: 旧 closing→finished 強制昇格)', () => {
    // 旧進行ゲームの枠継続(closing)を残したまま advance すると、新 current と並存して
    // active=2 になり配信枠の単一占有制約を破る(運用停止級の不整合)。LiveSchedule 内の枠切替で
    // 構造的に防ぐ。closing の吸収値(actualStartTime / finalElapsedSeconds)は finished に持ち越し。
    const anchorIso = '2026-06-21T10:00:00.000Z';

    it('旧 closing 1 件を保ったまま advance すると、旧 closing は finished に強制昇格し新 current が 1 件だけ立つ', async () => {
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

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
          makeGame('g3'),
        ]),
      });
      const result = await useCase.execute();

      expect(isOk(result)).toBe(true);
      const saved = lastSavedSnapshot(scheduleRepo);
      expect(saved?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g1', 'finished'],
        ['g2', 'current'],
        ['g3', 'scheduled'],
      ]);
      // 旧 closing の吸収値(actualStartTime / finalElapsedSeconds)は finished に持ち越し。
      expect(saved?.entries[0]?.actualStartTime).toBe(anchorIso);
      expect(saved?.entries[0]?.finalElapsedSeconds).toBe(25 * 60);
      // 永続化された schedule は active=1 不変条件を満たす(reconstruct が通る往復証跡)。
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

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute();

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

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute();

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('CONFLICT');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });
  });

  describe('execute(Repository 失敗系)', () => {
    it('liveScheduleRepository.load 失敗(永続データ破損等)は Result.error を伝播し save には触れない', async () => {
      const loadErr = appError('VALIDATION', '永続 LiveSchedule の再構成に失敗');
      const scheduleRepo = mockScheduleRepository(err(loadErr));
      const runRepo = mockRunRepository(ok(undefined));

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([]),
      });
      const result = await useCase.execute();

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

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute();

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(findErr);
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('liveScheduleRepository.save 失敗(EXTERNAL 書込失敗)は Result.error を伝播する', async () => {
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

      const useCase = new AdvanceProgressUseCase({
        liveScheduleRepository: scheduleRepo,
        runRepository: runRepo,
        gameCatalogRepository: catalogRepoFromGames([
          makeGame('g1'),
          makeGame('g2'),
        ]),
      });
      const result = await useCase.execute();

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(saveErr);
    });
  });
});

it('最後の枠継続から通常の次へ進むと古いRunを破棄する', async () => {
  const schedule = makeSchedule({ entries: [{
    gameId: 'g1', status: 'closing', actualStartTime: '2026-06-21T10:00:00.000Z', finalElapsedSeconds: 1500,
  }] });
  const runRepository = mockRunRepository(ok(makeRunWith({ gameId: 'g1', status: 'finished' })));
  const useCase = new AdvanceProgressUseCase({
    liveScheduleRepository: mockScheduleRepository(ok(schedule)), runRepository,
    gameCatalogRepository: catalogRepoFromGames([makeGame('g1')]),
  });
  expect((await useCase.execute()).success).toBe(true);
  expect(runRepository.removeMock).toHaveBeenCalledWith('g1');
});
