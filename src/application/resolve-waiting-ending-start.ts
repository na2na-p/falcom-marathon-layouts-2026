import type { ScheduleEndingDTO } from '@/application/master-catalog-source';
import type { WaitingScheduleViewDTO } from '@/application/waiting-schedule-read-contract';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import { projectEndingStart } from '@/domain/progress/ending-start-projection';

export const resolveWaitingEndingStart = (
  view: WaitingScheduleViewDTO | undefined,
  catalog: GameCatalogDTO | undefined,
  ending: ScheduleEndingDTO | null | undefined,
): WaitingScheduleViewDTO | undefined => {
  if (view === undefined || view.endingStartTime !== undefined) return view;
  const last = view.lastEntry;
  const game = catalog?.games.find((candidate) => candidate.id === last?.gameId);
  return {
    ...view,
    endingStartTime: projectEndingStart({
      lastGameStart: last?.startTime ?? undefined,
      estimateSeconds: game?.estimateSeconds,
      prepTimeSeconds: ending?.prepTimeSeconds ?? 0,
    }) ?? null,
  };
};
