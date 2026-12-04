import type { ScheduleEndingDTO } from '@/application/master-catalog-source';
import type { ScheduleEndingStore } from '@/application/schedule-ending-store';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

export const createScheduleEndingReplicantStore = (
  replicant: ReplicantValueStore<ScheduleEndingDTO | null>,
): ScheduleEndingStore => ({
  save: (ending): void => {
    // eslint-disable-next-line functional/immutable-data -- NodeCG の永続化境界
    replicant.value = ending;
  },
});
