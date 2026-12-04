import { resolveMeasuring } from '@/application/resolve-measuring';
import { ensureRunForCurrent } from '@/application/run-lifecycle';
import { planProgressTransition } from '@/domain/progress/progress-transition-plan';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';

type RewindScheduleUseCaseDeps = {
  readonly liveScheduleRepository: LiveScheduleRepository;
  readonly runRepository: RunRepository;
  readonly gameCatalogRepository: GameCatalogRepository;
};

export class RewindScheduleUseCase {
  constructor(private readonly deps: RewindScheduleUseCaseDeps) {}

  execute(): Promise<Result<void, AppError>> {
    return Promise.resolve(this.rewind());
  }

  private rewind(): Result<void, AppError> {
    const loaded = this.deps.liveScheduleRepository.load();
    if (isErr(loaded)) return loaded;
    const measuring = resolveMeasuring(loaded.data.toSnapshot(), this.deps.runRepository);
    if (isErr(measuring)) return measuring;
    const rewound = planProgressTransition(loaded.data, 'first', measuring.data);
    if (isErr(rewound)) return rewound;
    const removed = this.deps.runRepository.removeAll();
    if (isErr(removed)) return removed;
    const saved = this.deps.liveScheduleRepository.save(rewound.data);
    if (isErr(saved)) return saved;
    const current = this.deps.liveScheduleRepository.load();
    // 進行の保存後は Run の初期化に失敗しても成功応答を維持する。
    if (!isErr(current)) {
      ensureRunForCurrent(current.data, this.deps.runRepository, this.deps.gameCatalogRepository);
    }
    return ok(undefined);
  }
}
