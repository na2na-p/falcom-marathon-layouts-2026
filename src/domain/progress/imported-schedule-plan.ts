import type { GameDTO } from '@/domain/game/game';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { CreateProgressEntryParams } from '@/domain/progress/progress-entry';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr } from '@/domain/shared/result';

export class ImportedSchedulePlan {
  private constructor(private readonly entries: readonly CreateProgressEntryParams[]) {}

  static fromCatalog(
    games: readonly GameDTO[],
    timings: readonly { readonly gameId: string; readonly scheduledTime: string }[],
    backupGameIds: readonly string[],
  ): ImportedSchedulePlan {
    const backupIds = new Set(backupGameIds);
    const timingMap = new Map(timings.map((timing) => [timing.gameId, timing.scheduledTime]));
    const scheduledGames = games.filter((game) => !backupIds.has(game.id)).toSorted((a, b) => {
      const aTime = timingMap.get(a.id);
      const bTime = timingMap.get(b.id);
      if (aTime !== undefined && bTime !== undefined) {
        if (aTime < bTime) return -1;
        if (aTime > bTime) return 1;
        return 0;
      }
      if (aTime !== undefined) return -1;
      if (bTime !== undefined) return 1;
      return 0;
    });
    return new ImportedSchedulePlan(scheduledGames.map((game) => {
      const scheduledTime = timingMap.get(game.id);
      return {
        gameId: game.id, status: 'scheduled', prepTimeSeconds: game.defaultPrepSeconds,
        ...(scheduledTime === undefined ? {} : { scheduledStartTime: scheduledTime }),
      };
    }));
  }

  createSchedule(): Result<LiveSchedule, AppError> {
    const created = LiveSchedule.create({ entries: this.entries });
    return isErr(created) ? created : created.data.ensureCurrent();
  }

  refreshSchedule(schedule: LiveSchedule, importedGameIds: readonly string[]): Result<LiveSchedule, AppError> {
    const importedIds = new Set(importedGameIds);
    return schedule.refreshImportedPlans(this.entries.filter((entry) => importedIds.has(entry.gameId)).map((entry) => ({
      gameId: entry.gameId,
      prepTimeSeconds: entry.prepTimeSeconds ?? 0,
      ...(entry.scheduledStartTime === undefined ? {} : { scheduledStartTime: entry.scheduledStartTime }),
    })));
  }
}
