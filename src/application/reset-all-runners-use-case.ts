import { saveRunProgressSynchronization } from '@/application/save-run-progress-synchronization';
import { createGameId } from '@/domain/game/game-id';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';

type ResetAllRunnersInput = {
  readonly gameId: string;
};

type ResetAllRunnersUseCaseDeps = {
  readonly runRepository: RunRepository;
  readonly liveScheduleRepository: LiveScheduleRepository;
};

export class ResetAllRunnersUseCase {
  constructor(private readonly deps: ResetAllRunnersUseCaseDeps) {}

  execute(input: ResetAllRunnersInput): Promise<Result<void, AppError>> {
    return Promise.resolve(this.run(input));
  }

  private run(input: ResetAllRunnersInput): Result<void, AppError> {
    const gameIdResult = createGameId(input.gameId);
    if (isErr(gameIdResult)) return gameIdResult;

    const foundResult = this.deps.runRepository.findByGameId(gameIdResult.data);
    if (isErr(foundResult)) return foundResult;
    const run = foundResult.data;
    if (run === undefined) {
      return err(
        appError(
          'NOT_FOUND',
          `ResetAllRunners: 対象 Run が存在しない(gameId=${gameIdResult.data})`,
        ),
      );
    }

    const resetResult = run.reset();
    if (isErr(resetResult)) return resetResult;

    const saved = this.deps.runRepository.save(resetResult.data);
    if (isErr(saved)) return saved;

    const synchronized = saveRunProgressSynchronization(
      this.deps.liveScheduleRepository, run, resetResult.data, { kind: 'reset' },
    );
    return isErr(synchronized) ? synchronized : ok(undefined);
  }
}
