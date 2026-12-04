import { createGameId } from '@/domain/game/game-id';
import type { GameId } from '@/domain/game/game-id';
import type { PerformerId } from '@/domain/performer/performer-id';
import type { LiveSchedule } from '@/domain/progress/live-schedule';
import { selectActiveEntry } from '@/domain/progress/select-active-entry';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import { Run } from '@/domain/run/run';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';

const findActiveScheduleGameId = (schedule: LiveSchedule): string | undefined =>
  selectActiveEntry(schedule.toSnapshot()).entry?.gameId;

export const synchronizeRunForActiveScheduleChange = (params: {
  readonly previousSchedule: LiveSchedule;
  readonly schedule: LiveSchedule;
  readonly runRepository: RunRepository;
  readonly gameCatalogRepository: GameCatalogRepository;
}): Result<{ readonly schedule: LiveSchedule }, AppError> => {
  const schedule = params.schedule;
  const previousRunGameId = findActiveScheduleGameId(params.previousSchedule);

  const newActiveGameId = findActiveScheduleGameId(schedule);

  if (previousRunGameId === newActiveGameId) {
    return ok({ schedule });
  }

  if (previousRunGameId !== undefined) {
    const gameIdResult = createGameId(previousRunGameId);
    if (isErr(gameIdResult)) return gameIdResult;
    const removed = params.runRepository.remove(gameIdResult.data);
    if (isErr(removed)) return removed;
  }

  const ensured = ensureRunForCurrent(
    schedule,
    params.runRepository,
    params.gameCatalogRepository,
  );
  if (isErr(ensured)) return ensured;
  return ok({ schedule });
};

export const ensureRunForCurrent = (
  schedule: LiveSchedule,
  runRepository: RunRepository,
  gameCatalogRepository: GameCatalogRepository,
): Result<void, AppError> => {
  const currentGameId = findCurrentGameId(schedule);
  if (currentGameId === undefined) return ok(undefined);

  const gameIdResult = createGameId(currentGameId);
  if (isErr(gameIdResult)) return gameIdResult;

  const existingResult = runRepository.findByGameId(gameIdResult.data);
  if (isErr(existingResult)) return existingResult;
  if (existingResult.data !== undefined) {
    return ok(undefined);
  }

  const runnerIdsResult = resolveRunnerIds(
    gameCatalogRepository,
    gameIdResult.data,
  );
  if (isErr(runnerIdsResult)) return runnerIdsResult;
  if (runnerIdsResult.data.length === 0) return ok(undefined);

  const createdResult = Run.create(gameIdResult.data, runnerIdsResult.data);
  if (isErr(createdResult)) return createdResult;
  return runRepository.save(createdResult.data);
};

const findCurrentGameId = (
  schedule: LiveSchedule,
): string | undefined =>
  schedule
    .toSnapshot()
    .entries.find((entry) => entry.status === 'current')?.gameId;

const resolveRunnerIds = (
  catalogRepository: GameCatalogRepository,
  gameId: GameId,
): Result<readonly PerformerId[], AppError> => {
  const catalogResult = catalogRepository.load();
  if (isErr(catalogResult)) return catalogResult;
  const game = catalogResult.data.findById(gameId);
  if (game === undefined) return ok([]);
  return ok(game.runnerIds());
};
