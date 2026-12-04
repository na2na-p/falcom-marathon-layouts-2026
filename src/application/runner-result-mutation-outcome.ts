import type { RunnerResultMutationResult } from '@/application/runner-timing-contract';
import type { Run } from '@/domain/run/run';
import { appError } from '@/domain/shared/app-error';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';

export type RunnerResultMutationOutcomeDto = RunnerResultMutationResult;

export const projectRunnerResultMutationOutcome = (
  run: Run,
  performerId: string,
  raceClosed: boolean,
): Result<RunnerResultMutationOutcomeDto, AppError> => {
  const target = run.runnerStates.find((state) => state.performerId === performerId);
  if (target === undefined) return err(appError('NOT_FOUND', `走者が Run に存在しません: ${performerId}`));
  return ok({
    gameId: run.gameId, performerId, status: target.status,
    confirmed: target.status === 'finished', finishSeconds: target.finishTime ?? null, raceClosed,
  });
};
