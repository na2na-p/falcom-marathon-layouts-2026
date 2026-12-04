import { resolveMeasuring } from '@/application/resolve-measuring';
import {
  synchronizeRunForActiveScheduleChange,
} from '@/application/run-lifecycle';
import { createGameId } from '@/domain/game/game-id';
import { planProgressTransition } from '@/domain/progress/progress-transition-plan';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';

type MoveToGameInput = {
  readonly gameId: string;
};

type MoveToGameUseCaseDeps = {
  readonly liveScheduleRepository: LiveScheduleRepository;
  readonly runRepository: RunRepository;
  readonly gameCatalogRepository: GameCatalogRepository;
};

export class MoveToGameUseCase {
  constructor(private readonly deps: MoveToGameUseCaseDeps) {}

  execute(input: MoveToGameInput): Promise<Result<void, AppError>> {
    return Promise.resolve(this.run(input));
  }

  private run(input: MoveToGameInput): Result<void, AppError> {
    const inputGameIdResult = createGameId(input.gameId);
    if (isErr(inputGameIdResult)) return inputGameIdResult;

    const loaded = this.deps.liveScheduleRepository.load();
    if (isErr(loaded)) return loaded;
    const schedule = loaded.data;

    const measuringResult = resolveMeasuring(
      schedule.toSnapshot(),
      this.deps.runRepository,
    );
    if (isErr(measuringResult)) return measuringResult;

    const moved = planProgressTransition(schedule, { gameId: input.gameId }, measuringResult.data);
    if (isErr(moved)) return moved;

    const lifecycle = synchronizeRunForActiveScheduleChange({
      previousSchedule: schedule,
      schedule: moved.data,
      runRepository: this.deps.runRepository,
      gameCatalogRepository: this.deps.gameCatalogRepository,
    });
    if (isErr(lifecycle)) return lifecycle;

    const saved = this.deps.liveScheduleRepository.save(lifecycle.data.schedule);
    if (isErr(saved)) return saved;

    return ok(undefined);
  }
}
