import { resolveMeasuring } from '@/application/resolve-measuring';
import {
  synchronizeRunForActiveScheduleChange,
} from '@/application/run-lifecycle';
import { planProgressTransition } from '@/domain/progress/progress-transition-plan';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';

type AdvanceProgressUseCaseDeps = {
  readonly liveScheduleRepository: LiveScheduleRepository;
  readonly runRepository: RunRepository;
  readonly gameCatalogRepository: GameCatalogRepository;
};

export class AdvanceProgressUseCase {
  constructor(private readonly deps: AdvanceProgressUseCaseDeps) {}

  execute(): Promise<Result<void, AppError>> {
    return Promise.resolve(this.run());
  }

  private run(): Result<void, AppError> {
    const loaded = this.deps.liveScheduleRepository.load();
    if (isErr(loaded)) return loaded;
    const schedule = loaded.data;

    const measuringResult = resolveMeasuring(
      schedule.toSnapshot(),
      this.deps.runRepository,
    );
    if (isErr(measuringResult)) return measuringResult;

    const advanced = planProgressTransition(schedule, 'next', measuringResult.data);
    if (isErr(advanced)) return advanced;

    const lifecycle = synchronizeRunForActiveScheduleChange({
      previousSchedule: schedule,
      schedule: advanced.data,
      runRepository: this.deps.runRepository,
      gameCatalogRepository: this.deps.gameCatalogRepository,
    });
    if (isErr(lifecycle)) return lifecycle;

    const saved = this.deps.liveScheduleRepository.save(lifecycle.data.schedule);
    if (isErr(saved)) return saved;

    return ok(undefined);
  }
}
