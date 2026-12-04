import type { GameScheduledTiming } from '@/application/master-catalog-source';
import { ImportedSchedulePlan } from '@/domain/progress/imported-schedule-plan';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import { isErr, isOk } from '@/domain/shared/result';

export const reconcileImportedSchedule = (
  liveScheduleRepository: LiveScheduleRepository,
  gameCatalogRepository: GameCatalogRepository,
  runRepository: RunRepository,
  mode: 'diff' | 'replace',
  scheduledTimings: readonly GameScheduledTiming[],
  backupGameIds: readonly string[],
  importedGameIds: readonly string[],
): boolean => {
  const catalog = gameCatalogRepository.load();
  if (isErr(catalog)) return false;

  const plan = ImportedSchedulePlan.fromCatalog(catalog.data.toSnapshot().games, scheduledTimings, backupGameIds);

  if (mode === 'replace') {
    const removedAll = runRepository.removeAll();
    if (isErr(removedAll)) return false;
    const ensured = plan.createSchedule();
    if (isErr(ensured)) return false;
    return isOk(liveScheduleRepository.save(ensured.data));
  }

  const loaded = liveScheduleRepository.load();
  if (isErr(loaded)) return false;
  const refreshed = plan.refreshSchedule(loaded.data, importedGameIds);
  if (isErr(refreshed)) return false;
  return isOk(liveScheduleRepository.save(refreshed.data));
};

