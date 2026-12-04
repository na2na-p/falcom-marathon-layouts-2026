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
import { createDuration } from '@/domain/time/duration';

type EditRunnerResultInput =
  | {
      readonly gameId: string;
      readonly performerId: string;
      readonly action: 'adjust';
      readonly finishTimeSeconds: number;
    }
  | {
      readonly gameId: string;
      readonly performerId: string;
      readonly action: 'revert';
    };

type EditRunnerResultUseCaseDeps = {
  readonly runRepository: RunRepository;
  readonly liveScheduleRepository: LiveScheduleRepository;
};

export class EditRunnerResultUseCase {
  constructor(private readonly deps: EditRunnerResultUseCaseDeps) {}

  execute(input: EditRunnerResultInput): Promise<Result<RunnerResultMutationOutcomeDto, AppError>> {
    return Promise.resolve(this.run(input));
  }

  private run(input: EditRunnerResultInput): Result<RunnerResultMutationOutcomeDto, AppError> {
    const gameIdResult = createGameId(input.gameId);
    if (isErr(gameIdResult)) return gameIdResult;
    const performerIdResult = createPerformerId(input.performerId);
    if (isErr(performerIdResult)) return performerIdResult;

    const foundResult = this.deps.runRepository.findByGameId(gameIdResult.data);
    if (isErr(foundResult)) return foundResult;
    const run = foundResult.data;
    if (run === undefined) {
      return err(
        appError(
          'NOT_FOUND',
          `EditRunnerResult: 対象 Run が存在しない(gameId=${gameIdResult.data})`,
        ),
      );
    }

    if (input.action === 'adjust') {
      const finishTimeResult = createDuration(input.finishTimeSeconds);
      if (isErr(finishTimeResult)) return finishTimeResult;

      const adjustedResult = run.adjustRunnerFinishTime(
        performerIdResult.data,
        finishTimeResult.data,
      );
      if (isErr(adjustedResult)) return adjustedResult;

      const saved = this.deps.runRepository.save(adjustedResult.data);
      if (isErr(saved)) return saved;

      const synchronized = saveRunProgressSynchronization(this.deps.liveScheduleRepository, run, adjustedResult.data, {
        kind: 'correction',
      });
      if (isErr(synchronized)) return synchronized;
      return projectRunnerResultMutationOutcome(adjustedResult.data, input.performerId, synchronized.data);
    }

    const revertedResult = run.revertRunner(performerIdResult.data);
    if (isErr(revertedResult)) return revertedResult;
    const newRun = revertedResult.data;

    const savedRun = this.deps.runRepository.save(newRun);
    if (isErr(savedRun)) return savedRun;

    const synchronized = saveRunProgressSynchronization(this.deps.liveScheduleRepository, run, newRun, {
      kind: 'reopening',
    });
    if (isErr(synchronized)) return synchronized;
    return projectRunnerResultMutationOutcome(newRun, input.performerId, synchronized.data);
  }
}
