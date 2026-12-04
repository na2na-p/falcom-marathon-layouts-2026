import type { LiveSchedulePublisher } from '@/application/live-schedule-publisher';
import type { LiveSchedule } from '@/domain/progress/live-schedule';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import { isErr } from '@/domain/shared/result';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { reportSanitised } from '@/infrastructure/error-reporting/report-sanitised';
import { isolateAppMetrics, type AppMetrics } from '@/infrastructure/metrics/app-metrics';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';

type LiveMirrorSynchronizationQueueDeps = ErrorReportingDeps & {
  readonly metrics: AppMetrics;
  readonly synchronize: (schedule: LiveSchedule) => ReturnType<LiveSchedulePublisher['mirror']>;
  readonly onMirrorFailure: (cause: AppError) => void;
};

export class LiveMirrorSynchronizationQueue {
  private readonly inFlightRef: MutableRef<boolean> = { current: false };
  private readonly pendingRef: MutableRef<LiveSchedule | undefined> = {
    current: undefined,
  };

  private readonly metrics: AppMetrics;

  constructor(private readonly deps: LiveMirrorSynchronizationQueueDeps) {
    this.metrics = isolateAppMetrics(deps.metrics);
  }

  request(schedule: LiveSchedule): void {
    // eslint-disable-next-line functional/immutable-data -- 内部状態: pending スロットを最新 schedule で後勝ち上書き
    this.pendingRef.current = schedule;
    if (this.inFlightRef.current) return;
    // eslint-disable-next-line functional/immutable-data -- 内部状態: mirror 直列化ループの起点として走行中フラグを立てる
    this.inFlightRef.current = true;
    void this.drainMirror();
  }

  private async drainMirror(): Promise<void> {
    const schedule = this.pendingRef.current;
    if (schedule === undefined) {
      // eslint-disable-next-line functional/immutable-data -- 内部状態: pending が尽きたので走行中フラグを下ろす
      this.inFlightRef.current = false;
      return;
    }
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 取り出した schedule を消化するため pending を空にする
    this.pendingRef.current = undefined;
    await this.tryMirror(schedule);
    await this.drainMirror();
  }

  private async tryMirror(schedule: LiveSchedule): Promise<void> {
    try {
      const mirrored = await this.deps.synchronize(schedule);
      if (isErr(mirrored)) {
        this.notifyFailure(mirrored.error);
      } else if (mirrored.data === 'written') {
        this.metrics.recordLiveMirror('ok');
      }
    } catch (cause) {
      reportSanitised(this.deps.errorReporter, cause, 'mirroring-live-schedule-repository');
      this.notifyFailure(
        appError('EXTERNAL', 'mirror 連鎖で予期しない例外が発生しました', cause),
      );
    }
  }

  private notifyFailure(cause: AppError): void {
    this.metrics.recordLiveMirror('error');
    this.deps.onMirrorFailure(cause);
  }
}
