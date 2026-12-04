import { ENDING_LABEL } from '@/bundle/graphics/lib/ending-label';
import type { GameDTO } from '@/domain/game/game';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';
import { selectActiveEntry } from '@/domain/progress/select-active-entry';

type ResolvedCurrent = {
  readonly entry: ProgressEntryDTO;
  readonly game: GameDTO | undefined;
};

export const resolveGame = (
  catalog: GameCatalogDTO | undefined,
  gameId: string,
): GameDTO | undefined => catalog?.games.find((g) => g.id === gameId);

export const selectCurrent = (
  schedule: LiveScheduleDTO | undefined,
  catalog: GameCatalogDTO | undefined,
): ResolvedCurrent | undefined => {
  const { entry } = selectActiveEntry(schedule);
  if (entry === undefined) return undefined;
  return { entry, game: resolveGame(catalog, entry.gameId) };
};

export const selectNextScheduled = (
  schedule: LiveScheduleDTO | undefined,
): ProgressEntryDTO | typeof ENDING_LABEL | undefined => {
  const entries = schedule?.entries ?? [];
  const { entry: active } = selectActiveEntry(schedule);
  if (active === undefined) return undefined;
  const currentIndex = entries.indexOf(active);
  const next = entries
    .slice(currentIndex + 1)
    .find((e) => e.status === 'scheduled');
  return next ?? ENDING_LABEL;
};
