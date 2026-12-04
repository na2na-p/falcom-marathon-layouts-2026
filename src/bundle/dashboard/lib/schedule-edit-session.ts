import type { PendingChange, ScheduleProjection } from '@/bundle/dashboard/lib/schedule-projection';
import { projectSchedule } from '@/bundle/dashboard/lib/schedule-projection';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';

export class ScheduleEditSession {
  private constructor(
    private readonly changes: readonly PendingChange[] = [],
  ) {}

  static empty(): ScheduleEditSession {
    return new ScheduleEditSession();
  }

  get pendingChanges(): readonly PendingChange[] {
    return this.changes;
  }

  enqueue(change: PendingChange): ScheduleEditSession {
    return new ScheduleEditSession([...this.changes, change]);
  }

  acknowledge(): ScheduleEditSession {
    return new ScheduleEditSession(this.changes.slice(1));
  }

  project(observed: readonly ProgressEntryDTO[]): ScheduleProjection {
    return projectSchedule(observed, this.changes);
  }
}
