import { createGameId } from '@/domain/game/game-id';
import { createPerformerId } from '@/domain/performer/performer-id';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';
import { createWallClockTime } from '@/domain/time/wall-clock-time';

// 走者個別再開 入力。当該走者を paused → running に遷移させる。
type ResumeRunnerInput = {
  readonly gameId: string;
  readonly performerId: string;
  readonly now: string;
};

type ResumeRunnerUseCaseDeps = {
  readonly runRepository: RunRepository;
};

// 走者個別再開 UseCase。Run.resumeRunner に薄く委譲する。集約全体には波及せず当該走者のみ遷移
// させる。pausedAccumulation の加算は RunnerState.resume 内で完結する。
export class ResumeRunnerUseCase {
  constructor(private readonly deps: ResumeRunnerUseCaseDeps) {}

  execute(input: ResumeRunnerInput): Promise<Result<void, AppError>> {
    return Promise.resolve(this.run(input));
  }

  private run(input: ResumeRunnerInput): Result<void, AppError> {
    const gameIdResult = createGameId(input.gameId);
    if (isErr(gameIdResult)) return gameIdResult;
    const performerIdResult = createPerformerId(input.performerId);
    if (isErr(performerIdResult)) return performerIdResult;
    const nowResult = createWallClockTime(input.now);
    if (isErr(nowResult)) return nowResult;

    const foundResult = this.deps.runRepository.findByGameId(gameIdResult.data);
    if (isErr(foundResult)) return foundResult;
    const run = foundResult.data;
    if (run === undefined) {
      return err(
        appError(
          'NOT_FOUND',
          `ResumeRunner: 対象 Run が存在しない(gameId=${gameIdResult.data})`,
        ),
      );
    }

    const resumedResult = run.resumeRunner(
      performerIdResult.data,
      nowResult.data,
    );
    if (isErr(resumedResult)) return resumedResult;

    const saved = this.deps.runRepository.save(resumedResult.data);
    if (isErr(saved)) return saved;

    return ok(undefined);
  }
}
