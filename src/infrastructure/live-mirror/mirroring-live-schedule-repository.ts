import type { LiveSchedule } from '@/domain/progress/live-schedule';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr } from '@/domain/shared/result';

type MirroringLiveScheduleRepositoryDeps = {
  readonly inner: LiveScheduleRepository;
  readonly requestSynchronization: (schedule: LiveSchedule) => void;
};

export class MirroringLiveScheduleRepository implements LiveScheduleRepository {
  constructor(private readonly deps: MirroringLiveScheduleRepositoryDeps) {}

  load(): Result<LiveSchedule, AppError> {
    return this.deps.inner.load();
  }

  save(schedule: LiveSchedule): Result<void, AppError> {
    const saved = this.deps.inner.save(schedule);
    if (isErr(saved)) return saved;
    this.deps.requestSynchronization(schedule);
    return saved;
  }
}
