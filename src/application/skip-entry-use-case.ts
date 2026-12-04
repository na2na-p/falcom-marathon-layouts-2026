import {
  synchronizeRunForActiveScheduleChange,
} from '@/application/run-lifecycle';
import { createGameId } from '@/domain/game/game-id';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';

type SkipEntryAction = 'skip' | 'unskip';

type SkipEntryInput = {
  readonly gameId: string;
  readonly action: SkipEntryAction;
};

type SkipEntryUseCaseDeps = {
  readonly liveScheduleRepository: LiveScheduleRepository;
  readonly runRepository: RunRepository;
  readonly gameCatalogRepository: GameCatalogRepository;
};

export class SkipEntryUseCase {
  constructor(private readonly deps: SkipEntryUseCaseDeps) {}

  execute(input: SkipEntryInput): Promise<Result<void, AppError>> {
    return Promise.resolve(this.run(input));
  }

  private run(input: SkipEntryInput): Result<void, AppError> {
    const gameIdResult = createGameId(input.gameId);
    if (isErr(gameIdResult)) return gameIdResult;

    const loaded = this.deps.liveScheduleRepository.load();
    if (isErr(loaded)) return loaded;
    const schedule = loaded.data;

    const edited =
      input.action === 'skip'
        ? schedule.skip(input.gameId)
        : schedule.unskip(input.gameId);
    if (isErr(edited)) return edited;

    const lifecycle = synchronizeRunForActiveScheduleChange({
      previousSchedule: schedule,
      schedule: edited.data,
      runRepository: this.deps.runRepository,
      gameCatalogRepository: this.deps.gameCatalogRepository,
    });
    if (isErr(lifecycle)) return lifecycle;

    const saved = this.deps.liveScheduleRepository.save(lifecycle.data.schedule);
    if (isErr(saved)) return saved;

    return ok(undefined);
  }
}
