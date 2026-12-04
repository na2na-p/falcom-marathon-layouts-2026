import type { ScheduleEndingDTO } from '@/application/master-catalog-source';
import { effectiveScheduledStartTime } from '@/application/read-scheduled-game-plan';
import { resolveWaitingEndingStart } from '@/application/resolve-waiting-ending-start';
import type { ActiveRunDTO } from '@/application/run-observation-contract';
import type { WaitingScheduleViewDTO } from '@/application/waiting-schedule-read-contract';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import { selectActiveEntry } from '@/domain/progress/select-active-entry';
import { computeTimerStatus } from '@/domain/run/run';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import { copyProgressEntrySnapshot } from '@/infrastructure/replicant/copy-progress-entry-snapshot';
import type { ReplicantChangeSource } from '@/infrastructure/replicant/replicant-change-source';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

type WaitingScheduleViewProjectorDeps = ErrorReportingDeps & {
  readonly gameCatalogReplicant: ReplicantChangeSource<GameCatalogDTO>;
  readonly scheduleEndingReplicant: ReplicantChangeSource<ScheduleEndingDTO | null>;
  readonly liveScheduleReplicant: ReplicantChangeSource<LiveScheduleDTO>;
  readonly activeRunReplicant: ReplicantChangeSource<ActiveRunDTO>;
  readonly waitingScheduleViewReplicant: ReplicantValueStore<WaitingScheduleViewDTO>;
  readonly logger: { readonly warn: (message: string) => void } | undefined;
};

type WaitingScheduleViewProjector = Disposable & {
  readonly start: () => void;
  readonly stop: () => void;
};

export const createWaitingScheduleViewProjector = (
  deps: WaitingScheduleViewProjectorDeps,
): WaitingScheduleViewProjector => {
  const handlerRef: MutableRef<(() => void) | undefined> = { current: undefined };
  const safeProject = (): void => {
    try {
      const schedule = deps.liveScheduleReplicant.value;
      const entries = schedule?.entries ?? [];
      const { entry: active } = selectActiveEntry(schedule);
      const activeIndex = active === undefined ? -1 : entries.indexOf(active);
      const run = deps.activeRunReplicant.value?.run;
      const includeCurrent =
        active?.status === 'current' &&
        (run?.gameId !== active.gameId || computeTimerStatus(run) === 'notStarted');
      const upcomingEntries = [
        ...(includeCurrent ? [active] : []),
        ...entries.slice(activeIndex + 1).filter((entry) => entry.status === 'scheduled'),
      ].map(copyProgressEntrySnapshot);
      const last = entries.findLast((entry) => entry.status !== 'cancelled');
      const view: WaitingScheduleViewDTO = {
        upcomingEntries,
        lastEntry: last === undefined ? null : {
          gameId: last.gameId,
          startTime: effectiveScheduledStartTime(last) ?? null,
        },
      };
      // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant API の書込境界
      deps.waitingScheduleViewReplicant.value = resolveWaitingEndingStart(
        view, deps.gameCatalogReplicant.value, deps.scheduleEndingReplicant.value,
      );
    } catch (cause) {
      reportSafely(deps.errorReporter, cause, 'waiting-schedule-view-projector');
      const message = cause instanceof Error ? cause.message : String(cause);
      deps.logger?.warn(`waiting-schedule-view-projector: 射影中に想定外例外 ${message}`);
    }
  };
  const stop = (): void => {
    if (handlerRef.current === undefined) return;
    deps.liveScheduleReplicant.off('change', handlerRef.current);
    deps.activeRunReplicant.off('change', handlerRef.current);
    deps.gameCatalogReplicant.off('change', handlerRef.current);
    deps.scheduleEndingReplicant.off('change', handlerRef.current);
    // eslint-disable-next-line functional/immutable-data -- 購読ハンドラの内部セル
    handlerRef.current = undefined;
  };
  return {
    start: (): void => {
      stop();
      // eslint-disable-next-line functional/immutable-data -- 購読ハンドラの内部セル
      handlerRef.current = safeProject;
      deps.liveScheduleReplicant.on('change', safeProject);
      deps.activeRunReplicant.on('change', safeProject);
      deps.gameCatalogReplicant.on('change', safeProject);
      deps.scheduleEndingReplicant.on('change', safeProject);
      safeProject();
    },
    stop,
    [Symbol.dispose]: stop,
  };
};
