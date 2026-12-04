import { defineReplicantRead } from '@/application/replicant-subscription';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';

export type WaitingScheduleViewDTO = {
  readonly endingStartTime?: string | null;
  readonly upcomingEntries: readonly ProgressEntryDTO[];
  readonly lastEntry: {
    readonly gameId: string;
    readonly startTime: string | null;
  } | null;
};

export const waitingScheduleViewRead = defineReplicantRead<WaitingScheduleViewDTO>()('waitingScheduleView');
