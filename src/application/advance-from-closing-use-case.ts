import { synchronizeRunForActiveScheduleChange } from '@/application/run-lifecycle';
import { createGameId } from '@/domain/game/game-id';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';

type AdvanceFromClosingInput = {
  readonly gameId: string;
};

type AdvanceFromClosingUseCaseDeps = {
  readonly liveScheduleRepository: LiveScheduleRepository;
  readonly runRepository: RunRepository;
  readonly gameCatalogRepository: GameCatalogRepository;
};

export class AdvanceFromClosingUseCase {
  constructor(private readonly deps: AdvanceFromClosingUseCaseDeps) {}

  execute(input: AdvanceFromClosingInput): Promise<Result<void, AppError>> {
    return Promise.resolve(this.run(input));
  }

  private run(input: AdvanceFromClosingInput): Result<void, AppError> {
    const gameIdResult = createGameId(input.gameId);
    if (isErr(gameIdResult)) return gameIdResult;

    const loaded = this.deps.liveScheduleRepository.load();
    if (isErr(loaded)) return loaded;

    const advanced = loaded.data.advanceFromClosing(gameIdResult.data);
    if (isErr(advanced)) return advanced;

    const lifecycle = synchronizeRunForActiveScheduleChange({
      previousSchedule: loaded.data,
      schedule: advanced.data,
      runRepository: this.deps.runRepository,
      gameCatalogRepository: this.deps.gameCatalogRepository,
    });
    if (isErr(lifecycle)) return lifecycle;

    const saved = this.deps.liveScheduleRepository.save(lifecycle.data.schedule);
    if (isErr(saved)) return saved;

    return ok(undefined);
  }
}
