import type { PerformerId } from '@/domain/performer/performer-id';
import type { Duration } from '@/domain/time/duration';

export type ConfirmedRunnerResult = {
  readonly performerId: PerformerId;
  readonly finishTime: Duration;
};
