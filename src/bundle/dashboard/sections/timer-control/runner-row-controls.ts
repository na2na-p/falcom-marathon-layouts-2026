import type { RunnerRowView } from '@/bundle/dashboard/sections/timer-control/build-runner-views';
import { RunnerLifecyclePolicy } from '@/domain/run/runner-lifecycle-policy';

type RunnerOperationAvailability = {
  readonly canPlay: boolean;
  readonly canPause: boolean;
  readonly canFinish: boolean;
  readonly canForfeit: boolean;
  readonly canAdjustFinishTime: boolean;
  readonly canRevertConfirmation: boolean;
};

export const runnerRowControls = (runner: RunnerRowView): RunnerOperationAvailability => {
  const operable = runner.present && runner.inCatalog;
  const allows = (operation: Parameters<typeof RunnerLifecyclePolicy.allows>[0]): boolean =>
    RunnerLifecyclePolicy.allows(operation, runner.status);
  return {
    canPlay: operable && (allows('start') || allows('resume')),
    canPause: operable && allows('pause'),
    canFinish: operable && allows('finish'),
    canForfeit: operable && allows('forfeit'),
    canAdjustFinishTime: runner.present && allows('adjustFinishTime'),
    canRevertConfirmation: runner.present && allows('revert'),
  };
};
