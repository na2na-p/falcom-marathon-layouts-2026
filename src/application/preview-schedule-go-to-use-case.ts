import { projectScheduleProgressResult } from '@/application/project-schedule-progress-result';
import type { ProgressResult, ScheduleGoToTarget } from '@/application/schedule-operation-contract';
import { planProgressTransition } from '@/domain/progress/progress-transition-plan';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';

export class PreviewScheduleGoToUseCase {
  constructor(private readonly repository: LiveScheduleRepository) {}

  execute(target: ScheduleGoToTarget): Result<ProgressResult, AppError> {
    const loaded = this.repository.load();
    if (isErr(loaded)) return loaded;
    const planned = planProgressTransition(loaded.data, target, false);
    if (isErr(planned)) return planned;
    return ok(projectScheduleProgressResult(planned.data, false));
  }
}
