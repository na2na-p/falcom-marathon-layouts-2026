import { buildLiveMirrorEntries } from '@/application/build-live-mirror-entries';
import { selectLiveMirrorRunAnchorGameId } from '@/application/live-mirror-start-time-projection';
import type { CurrentRunAnchor } from '@/application/live-mirror-start-time-projection';
import type { LiveSchedulePublisher } from '@/application/live-schedule-publisher';
import { createGameId } from '@/domain/game/game-id';
import type { LiveSchedule } from '@/domain/progress/live-schedule';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';

type LiveScheduleMirrorSynchronizerDeps = {
  readonly gameCatalogRepository: GameCatalogRepository;
  readonly runRepository: RunRepository;
  readonly mirrorGateway: LiveSchedulePublisher;
};

export class LiveScheduleMirrorSynchronizer {
  constructor(private readonly deps: LiveScheduleMirrorSynchronizerDeps) {}

  async synchronize(schedule: LiveSchedule): ReturnType<LiveSchedulePublisher['mirror']> {
    const catalog = this.deps.gameCatalogRepository.load();
    if (isErr(catalog)) {
      return catalog;
    }
    const anchor = this.resolveCurrentRunAnchor(schedule);
    if (isErr(anchor)) {
      return anchor;
    }
    const entries = buildLiveMirrorEntries(
      schedule,
      catalog.data,
      anchor.data,
    );
    return this.deps.mirrorGateway.mirror(entries);
  }

  private resolveCurrentRunAnchor(
    schedule: LiveSchedule,
  ): Result<CurrentRunAnchor | undefined, AppError> {
    const gameId = selectLiveMirrorRunAnchorGameId(schedule);
    if (gameId === undefined) return ok(undefined);
    const gameIdResult = createGameId(gameId);
    if (isErr(gameIdResult)) return ok(undefined);

    const runResult = this.deps.runRepository.findByGameId(gameIdResult.data);
    if (isErr(runResult)) return runResult;
    const anchorTime = runResult.data?.anchor?.actualStartTime;
    if (anchorTime === undefined) return ok(undefined);
    return ok({ gameId, actualStartTime: anchorTime });
  }
}
