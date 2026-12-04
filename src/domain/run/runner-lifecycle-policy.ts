import type { RunnerStatus } from '@/domain/run/runner-status';

const lifecycleTransitions = {
  start: ['notStarted'],
  pause: ['running'],
  resume: ['paused'],
  finish: ['running', 'paused'],
  forfeit: ['running', 'paused'],
  revert: ['finished', 'forfeit'],
  adjustFinishTime: ['finished'],
} as const satisfies Record<string, readonly RunnerStatus[]>;

export const RunnerLifecyclePolicy = {
  allows(operation: keyof typeof lifecycleTransitions, status: RunnerStatus): boolean {
    return lifecycleTransitions[operation].some((source) => source === status);
  },
};
