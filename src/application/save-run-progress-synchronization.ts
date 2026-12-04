import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { Run } from '@/domain/run/run';
import type { RunProgressChange } from '@/domain/run/run-progress-synchronization';
import { RunProgressSynchronization } from '@/domain/run/run-progress-synchronization';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';

export const saveRunProgressSynchronization = (
  repository: LiveScheduleRepository,
  previous: Run,
  run: Run,
  change: RunProgressChange,
): Result<boolean, AppError> => {
  if (!RunProgressSynchronization.requiresSchedule(previous, run, change)) return ok(false);
  const loaded = repository.load();
  if (isErr(loaded)) return loaded;
  const synchronized = RunProgressSynchronization.apply(loaded.data, previous, run, change);
  if (isErr(synchronized)) return synchronized;
  if (synchronized.data === loaded.data) return ok(false);
  const saved = repository.save(synchronized.data);
  if (isErr(saved)) return saved;
  const previousStatus = loaded.data.toSnapshot().entries.find((entry) => entry.gameId === run.gameId)?.status;
  const nextStatus = synchronized.data.toSnapshot().entries.find((entry) => entry.gameId === run.gameId)?.status;
  return ok(previousStatus !== 'closing' && nextStatus === 'closing');
};
