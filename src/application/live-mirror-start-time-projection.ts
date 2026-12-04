import { effectiveScheduledStartTime } from '@/application/read-scheduled-game-plan';
import type { LiveSchedule } from '@/domain/progress/live-schedule';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';

export type CurrentRunAnchor = {
  readonly gameId: string;
  readonly actualStartTime: string;
};

export const selectLiveMirrorRunAnchorGameId = (schedule: LiveSchedule): string | undefined =>
  schedule.toSnapshot().entries.find((entry) => entry.status === 'current')?.gameId;

export const projectLiveMirrorStartTime = (
  entry: ProgressEntryDTO,
  currentRun: CurrentRunAnchor | undefined,
): string => {
  switch (entry.status) {
    case 'current':
      return currentRun?.gameId === entry.gameId
        ? currentRun.actualStartTime : effectiveScheduledStartTime(entry) ?? '';
    case 'closing':
    case 'finished': return entry.actualStartTime ?? '';
    case 'scheduled':
    case 'cancelled': return effectiveScheduledStartTime(entry) ?? '';
  }
};
