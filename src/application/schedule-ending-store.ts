import type { ScheduleEndingDTO } from '@/application/master-catalog-source';

export type ScheduleEndingStore = {
  readonly save: (ending: ScheduleEndingDTO | null) => void;
};
