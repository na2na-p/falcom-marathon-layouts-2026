import type { LiveSchedule } from '@/domain/progress/live-schedule';
import type { Run } from '@/domain/run/run';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';
import type { WallClockTime } from '@/domain/time/wall-clock-time';
import { createWallClockTime } from '@/domain/time/wall-clock-time';

export type RunProgressChange =
  | { readonly kind: 'termination'; readonly now: WallClockTime }
  | { readonly kind: 'correction' }
  | { readonly kind: 'reopening' }
  | { readonly kind: 'reset' };

export const RunProgressSynchronization = {
  requiresSchedule: (previous: Run, run: Run, change: RunProgressChange): boolean => {
    if (change.kind === 'termination') return run.allRunnersTerminated();
    if (change.kind === 'reopening') return previous.allRunnersTerminated();
    return true;
  },

  apply: (
    schedule: LiveSchedule, previous: Run, run: Run, change: RunProgressChange,
  ): Result<LiveSchedule, AppError> => {
    if (!RunProgressSynchronization.requiresSchedule(previous, run, change)) return ok(schedule);
    const entry = schedule.toSnapshot().entries.find((item) => item.gameId === run.gameId);
    if (change.kind === 'reset') {
      return entry?.status === 'closing' ? schedule.revertFromClosing(run.gameId) : ok(schedule);
    }
    if (change.kind === 'reopening') {
      return schedule.revertFromClosing(run.gameId);
    }
    if (change.kind === 'termination') {
      if (entry?.status === 'closing' || entry?.status === 'finished') {
        return ok(schedule);
      }
      return schedule.markClosing(run.gameId, run.toCompletionResult(change.now));
    }
    if (entry === undefined) {
      return err(appError('NOT_FOUND', `指定された進行エントリが存在しません: ${run.gameId}`));
    }
    if (entry.status === 'current') return ok(schedule);
    if (entry.status !== 'closing' && entry.status !== 'finished') {
      return err(appError('VALIDATION', '完了済みのエントリが必要です'));
    }
    const referenceTime = entry.completedAt ?? entry.actualStartTime;
    if (referenceTime === undefined) return err(appError('VALIDATION', '実開始時刻が必要です'));
    const completedAt = createWallClockTime(referenceTime);
    if (isErr(completedAt)) return completedAt;
    return schedule.replaceCompletion(run.gameId, run.toCompletionResult(completedAt.data));
  },
} as const;
