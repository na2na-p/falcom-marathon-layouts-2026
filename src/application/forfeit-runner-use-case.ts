import { projectRunnerResultMutationOutcome } from '@/application/runner-result-mutation-outcome';
import type { RunnerResultMutationOutcomeDto } from '@/application/runner-result-mutation-outcome';
import { saveRunProgressSynchronization } from '@/application/save-run-progress-synchronization';
import { createGameId } from '@/domain/game/game-id';
import { createPerformerId } from '@/domain/performer/performer-id';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr } from '@/domain/shared/result';
import { createWallClockTime } from '@/domain/time/wall-clock-time';

type ForfeitRunnerInput = {
  readonly gameId: string;
  readonly performerId: string;
  readonly reason: string;
  readonly now: string;
};

type ForfeitRunnerUseCaseDeps = {
  readonly runRepository: RunRepository;
  readonly liveScheduleRepository: LiveScheduleRepository;
};

export class ForfeitRunnerUseCase {
  constructor(private readonly deps: ForfeitRunnerUseCaseDeps) {}

  execute(input: ForfeitRunnerInput): Promise<Result<RunnerResultMutationOutcomeDto, AppError>> {
    return Promise.resolve(this.run(input));
  }

  private run(input: ForfeitRunnerInput): Result<RunnerResultMutationOutcomeDto, AppError> {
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
          `ForfeitRunner: 対象 Run が存在しない(gameId=${gameIdResult.data})`,
        ),
      );
    }

    const forfeitedResult = run.confirmRunnerForfeit(performerIdResult.data, input.reason, nowResult.data);
    if (isErr(forfeitedResult)) return forfeitedResult;
    const newRun = forfeitedResult.data;

    if (newRun !== run) {
      const savedRun = this.deps.runRepository.save(newRun);
      if (isErr(savedRun)) return savedRun;
    }

    const synchronized = saveRunProgressSynchronization(this.deps.liveScheduleRepository, run, newRun, {
      kind: 'termination', now: nowResult.data,
    });
    if (isErr(synchronized)) return synchronized;
    return projectRunnerResultMutationOutcome(newRun, input.performerId, synchronized.data);
  }
}
