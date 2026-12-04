import type { ScheduledGamePlanSnapshot } from '@/domain/progress/scheduled-game-plan';
import { ScheduledGamePlan } from '@/domain/progress/scheduled-game-plan';

export const effectiveScheduledStartTime = (snapshot: ScheduledGamePlanSnapshot): string | undefined => {
  return ScheduledGamePlan.readEffectiveValues(snapshot).scheduledStartTime;
};

export const effectivePrepTimeSeconds = (snapshot: ScheduledGamePlanSnapshot): number | undefined => {
  return ScheduledGamePlan.readEffectiveValues(snapshot).prepTimeSeconds;
};
