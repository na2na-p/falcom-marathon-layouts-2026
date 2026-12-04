import { defineReplicantRead } from '@/application/replicant-subscription';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';

export const liveScheduleRead = defineReplicantRead<LiveScheduleDTO>()('liveSchedule');

export const runScheduleViewRead = defineReplicantRead<LiveScheduleDTO>()('runScheduleView');
