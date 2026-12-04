import type { LiveSchedule } from '@/domain/progress/live-schedule';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

type ProgressTransitionTarget = 'next' | 'first' | { readonly gameId: string };

export const planProgressTransition = (
  schedule: LiveSchedule,
  target: ProgressTransitionTarget,
  measuring: boolean,
): Result<LiveSchedule, AppError> => {
  if (target === 'next') return schedule.advanceToNext(measuring);
  if (target === 'first') return schedule.rewind(measuring);
  return schedule.moveTo(target.gameId, measuring);
};
