import type { TimerDisplayDTO } from '@/application/run-observation-contract';
import type { ProjectTimerDisplayDeps } from '@/bundle/extension/timer-display-projector';
import { projectTimerDisplayNow } from '@/bundle/extension/timer-display-projector';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

export const triggerProjectTimerDisplay = (
  activeRunReplicant: ProjectTimerDisplayDeps['activeRunReplicant'],
  liveScheduleReplicant: ProjectTimerDisplayDeps['liveScheduleReplicant'],
  runRepository: RunRepository,
  timerDisplayReplicant: ReplicantValueStore<TimerDisplayDTO>,
  now: string,
): boolean =>
  projectTimerDisplayNow({
    activeRunReplicant,
    liveScheduleReplicant,
    runRepository,
    timerDisplayReplicant,
    dateNow: () => now,
  });

