import { defineReplicantRead } from '@/application/replicant-subscription';
import type { RunDTO } from '@/domain/run/run';
import type { RunnerStatus } from '@/domain/run/runner-status';

export type ActiveRunDTO = {
  readonly run: RunDTO | null;
};

export type TimerDisplayDTO = {
  readonly gameId: string | null;
  readonly elapsedSeconds: number;
  readonly status: RunnerStatus;
};

export type CurrentGameIdDTO = {
  readonly gameId: string | null;
};

export const activeRunRead = defineReplicantRead<ActiveRunDTO>()('activeRun');

export const timerDisplayRead = defineReplicantRead<TimerDisplayDTO>()('timerDisplay');

export const currentGameIdRead = defineReplicantRead<CurrentGameIdDTO>()('currentGameId');
