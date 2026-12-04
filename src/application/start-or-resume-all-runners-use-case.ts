import { createGameId } from '@/domain/game/game-id';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';
import { createWallClockTime } from '@/domain/time/wall-clock-time';

type StartOrResumeAllRunnersInput = {
  readonly gameId: string;
  readonly now: string;
};

type StartOrResumeAllRunnersUseCaseDeps = {
  readonly runRepository: RunRepository;
};

export class StartOrResumeAllRunnersUseCase {
  constructor(private readonly deps: StartOrResumeAllRunnersUseCaseDeps) {}

  execute(input: StartOrResumeAllRunnersInput): Promise<Result<void, AppError>> {
    return Promise.resolve(this.run(input));
  }

  private run(input: StartOrResumeAllRunnersInput): Result<void, AppError> {
    const gameIdResult = createGameId(input.gameId);
    if (isErr(gameIdResult)) return gameIdResult;
    const nowResult = createWallClockTime(input.now);
    if (isErr(nowResult)) return nowResult;

    const foundResult = this.deps.runRepository.findByGameId(gameIdResult.data);
    if (isErr(foundResult)) return foundResult;
    const run = foundResult.data;
    if (run === undefined) {
      return err(
        appError(
          'NOT_FOUND',
          `StartAllRunners: 対象 Run が存在しない(gameId=${gameIdResult.data})`,
        ),
      );
    }

    const operatedResult = run.startOrResumeAll(nowResult.data);
    if (isErr(operatedResult)) return operatedResult;

    const saved = this.deps.runRepository.save(operatedResult.data);
    if (isErr(saved)) return saved;

    return ok(undefined);
  }
}
