import type { ProgressResult } from '@/application/schedule-operation-contract';
import type { LiveSchedule } from '@/domain/progress/live-schedule';

export const projectScheduleProgressResult = (schedule: LiveSchedule, committed: boolean): ProgressResult => {
  const entries = schedule.toSnapshot().entries;
  return {
    committed,
    currentGameId: entries.find((entry) => entry.status === 'current')?.gameId ?? null,
    hasNext: entries.some((entry) => entry.status === 'scheduled'),
  };
};
