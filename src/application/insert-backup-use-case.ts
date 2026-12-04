import { synchronizeRunForActiveScheduleChange } from '@/application/run-lifecycle';
import { createGameId } from '@/domain/game/game-id';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';

type InsertBackupInput = {
  readonly gameId: string;
  readonly position: number;
};

type InsertBackupUseCaseDeps = {
  readonly runRepository: RunRepository;
  readonly liveScheduleRepository: LiveScheduleRepository;
  readonly gameCatalogRepository: GameCatalogRepository;
};

export class InsertBackupUseCase {
  constructor(private readonly deps: InsertBackupUseCaseDeps) {}

  execute(input: InsertBackupInput): Promise<Result<void, AppError>> {
    return Promise.resolve(this.run(input));
  }

  private run(input: InsertBackupInput): Result<void, AppError> {
    const gameIdResult = createGameId(input.gameId);
    if (isErr(gameIdResult)) return gameIdResult;

    const catalogResult = this.deps.gameCatalogRepository.load();
    if (isErr(catalogResult)) return catalogResult;
    const game = catalogResult.data.findById(gameIdResult.data);
    if (game === undefined) {
      return err(
        appError(
          'NOT_FOUND',
          `差し込み対象がマスタ取込済みである必要があります: ${input.gameId}`,
        ),
      );
    }

    const loaded = this.deps.liveScheduleRepository.load();
    if (isErr(loaded)) return loaded;

    const inserted = loaded.data.insertBackup(
      input.gameId,
      input.position,
      game.defaultPrepTime,
    );
    if (isErr(inserted)) return inserted;

    const lifecycle = synchronizeRunForActiveScheduleChange({
      previousSchedule: loaded.data, schedule: inserted.data,
      runRepository: this.deps.runRepository, gameCatalogRepository: this.deps.gameCatalogRepository,
    });
    if (isErr(lifecycle)) return lifecycle;
    const saved = this.deps.liveScheduleRepository.save(lifecycle.data.schedule);
    if (isErr(saved)) return saved;

    return ok(undefined);
  }
}
