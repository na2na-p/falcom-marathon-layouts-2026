import {
  createPerformerId,
  type PerformerId,
} from '@/domain/performer/performer-id';
import type { ActualStartAnchor } from '@/domain/run/actual-start-anchor';
import type { ForfeitResultDTO } from '@/domain/run/forfeit-result';
import { ForfeitResult } from '@/domain/run/forfeit-result';
import { RunnerLifecyclePolicy } from '@/domain/run/runner-lifecycle-policy';
import type { RunnerStatus } from '@/domain/run/runner-status';
import { createRunnerStatus, isTerminated } from '@/domain/run/runner-status';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isOk, ok } from '@/domain/shared/result';
import type { CorrectionOffset } from '@/domain/time/correction-offset';
import type { Duration } from '@/domain/time/duration';
import { createDuration, zeroDuration } from '@/domain/time/duration';
import type { WallClockTime } from '@/domain/time/wall-clock-time';
import { createWallClockTime, toEpochMs } from '@/domain/time/wall-clock-time';

// Replicant に載せるプレーン JSON 表現。time 量は秒・走者識別子はブランド除去後の文字列。
// 任意項目 (finishTimeSeconds / lastPausedAt / forfeitResult) は未確定時にキー自体を持たせない。
// pausedAccumulationSeconds は per-runner で保持し、bulk / per-runner どちらの pause/resume にも対応する。
export type RunnerStateDTO = {
  readonly performerId: string;
  readonly status: RunnerStatus;
  readonly pausedAccumulationSeconds: number;
  readonly lastPausedAt?: string;
  readonly finishTimeSeconds?: number;
  readonly forfeitResult?: ForfeitResultDTO;
};

type RunnerStateProps = {
  readonly performerId: PerformerId;
  readonly status: RunnerStatus;
  readonly pausedAccumulation: Duration;
  readonly lastPausedAt: WallClockTime | undefined;
  readonly finishTime: Duration | undefined;
  readonly forfeitResult: ForfeitResult | undefined;
};

// Run 集約内 Entity (不変)。走者ごとのライフサイクル状態と完走/リタイア確定値を保持する。
// 状態変更は新インスタンスを返す。集約境界内 (Run) からのみ操作される。
// 識別子は PerformerId (集約内一意性は Run が保証)。
export class RunnerState {
  private constructor(private readonly props: RunnerStateProps) {}

  // 未起動 (notStarted) の RunnerState を生成する。走者は master catalog 由来で自動 populate される。
  static create(performerId: PerformerId): RunnerState {
    return new RunnerState({
      performerId,
      status: 'notStarted',
      pausedAccumulation: zeroDuration(),
      lastPausedAt: undefined,
      finishTime: undefined,
      forfeitResult: undefined,
    });
  }

  static reconstruct(dto: RunnerStateDTO): Result<RunnerState, AppError> {
    const idResult = createPerformerId(dto.performerId);
    if (!isOk(idResult)) {
      return err(
        appError(
          'VALIDATION',
          `RunnerState 復元失敗: performerId が不正 (${idResult.error.message})`,
        ),
      );
    }
    const statusResult = createRunnerStatus(dto.status);
    if (!isOk(statusResult)) {
      return err(
        appError(
          'VALIDATION',
          `RunnerState 復元失敗: status が不正 (${statusResult.error.message})`,
        ),
      );
    }
    const pausedResult = createDuration(dto.pausedAccumulationSeconds);
    if (!isOk(pausedResult)) {
      return err(
        appError(
          'VALIDATION',
          `RunnerState 復元失敗: pausedAccumulationSeconds が不正 (${pausedResult.error.message})`,
        ),
      );
    }
    const lastPausedAtResult: Result<WallClockTime | undefined, AppError> =
      ((): Result<WallClockTime | undefined, AppError> => {
        if (dto.lastPausedAt === undefined) return ok(undefined);
        const r = createWallClockTime(dto.lastPausedAt);
        if (!isOk(r)) {
          return err(
            appError(
              'VALIDATION',
              `RunnerState 復元失敗: lastPausedAt が不正 (${r.error.message})`,
            ),
          );
        }
        return ok(r.data);
      })();
    if (!isOk(lastPausedAtResult)) return err(lastPausedAtResult.error);
    const lastPausedAt = lastPausedAtResult.data;
    const finishTime: Duration | undefined = ((): Duration | undefined => {
      if (dto.finishTimeSeconds === undefined) return undefined;
      const r = createDuration(dto.finishTimeSeconds);
      return isOk(r) ? r.data : undefined;
    })();
    if (dto.finishTimeSeconds !== undefined && finishTime === undefined) {
      return err(
        appError(
          'VALIDATION',
          `RunnerState 復元失敗: finishTimeSeconds が不正 (${dto.finishTimeSeconds})`,
        ),
      );
    }
    const forfeitResult: ForfeitResult | undefined = ((): ForfeitResult | undefined => {
      if (dto.forfeitResult === undefined) return undefined;
      const r = ForfeitResult.reconstruct(dto.forfeitResult);
      return isOk(r) ? r.data : undefined;
    })();
    if (dto.forfeitResult !== undefined && forfeitResult === undefined) {
      return err(
        appError(
          'VALIDATION',
          'RunnerState 復元失敗: forfeitResult が不正',
        ),
      );
    }
    // 不変条件: status と finishTime / forfeitResult / lastPausedAt の整合。
    // 凍結すべき走者(paused / forfeit)が凍結値を欠くと now 基準で経過が進み続けるため復元を拒む。
    if (statusResult.data === 'finished' && finishTime === undefined) {
      return err(
        appError(
          'VALIDATION',
          'RunnerState 復元失敗: status=finished だが finishTime が未設定',
        ),
      );
    }
    if (statusResult.data === 'forfeit' && forfeitResult === undefined) {
      return err(
        appError(
          'VALIDATION',
          'RunnerState 復元失敗: status=forfeit だが forfeitResult が未設定',
        ),
      );
    }
    if (statusResult.data === 'forfeit' && finishTime === undefined) {
      return err(
        appError(
          'VALIDATION',
          'RunnerState 復元失敗: status=forfeit だが finishTime が未設定',
        ),
      );
    }
    if (statusResult.data === 'paused' && lastPausedAt === undefined) {
      return err(
        appError(
          'VALIDATION',
          'RunnerState 復元失敗: status=paused だが lastPausedAt が未設定',
        ),
      );
    }
    return ok(
      new RunnerState({
        performerId: idResult.data,
        status: statusResult.data,
        pausedAccumulation: pausedResult.data,
        lastPausedAt,
        finishTime,
        forfeitResult,
      }),
    );
  }

  get performerId(): PerformerId {
    return this.props.performerId;
  }

  get status(): RunnerStatus {
    return this.props.status;
  }

  get finishTime(): Duration | undefined {
    return this.props.finishTime;
  }

  // 終端判定 (finished or forfeit)。Run.allRunnersTerminated で使う。
  get isTerminated(): boolean {
    return isTerminated(this.props.status);
  }

  // notStarted → running。Run.start から呼ばれる集約内 API。
  start(): Result<RunnerState, AppError> {
    if (!RunnerLifecyclePolicy.allows('start', this.props.status)) {
      return err(
        appError(
          'CONFLICT',
          `RunnerState.start: ${this.props.performerId} は ${this.props.status} で開始できない (未起動のみ可)`,
        ),
      );
    }
    return ok(new RunnerState({ ...this.props, status: 'running' }));
  }

  // running → paused。lastPausedAt に now を保持して再開時の累計加算に使う。
  pause(now: WallClockTime): Result<RunnerState, AppError> {
    if (!RunnerLifecyclePolicy.allows('pause', this.props.status)) {
      return err(
        appError(
          'CONFLICT',
          `RunnerState.pause: ${this.props.performerId} は ${this.props.status} で一時停止できない (計測中のみ可)`,
        ),
      );
    }
    return ok(
      new RunnerState({ ...this.props, status: 'paused', lastPausedAt: now }),
    );
  }

  // paused → running。(now - lastPausedAt) を pausedAccumulation に加算する。
  resume(now: WallClockTime): Result<RunnerState, AppError> {
    if (!RunnerLifecyclePolicy.allows('resume', this.props.status)) {
      return err(
        appError(
          'CONFLICT',
          `RunnerState.resume: ${this.props.performerId} は ${this.props.status} で再開できない (一時停止のみ可)`,
        ),
      );
    }
    if (this.props.lastPausedAt === undefined) {
      return err(
        appError(
          'INTERNAL',
          `RunnerState.resume: ${this.props.performerId} の lastPausedAt が未設定 (状態整合崩れ)`,
        ),
      );
    }
    const lastMs = toEpochMs(this.props.lastPausedAt);
    const nowMs = toEpochMs(now);
    const deltaSeconds = Math.floor((nowMs - lastMs) / 1000);
    if (deltaSeconds < 0) {
      return err(
        appError(
          'CONFLICT',
          `RunnerState.resume: ${this.props.performerId} の再開時刻が一時停止時刻より過去 (now < lastPausedAt)`,
        ),
      );
    }
    const nextAccum = this.props.pausedAccumulation + deltaSeconds;
    const accumResult = createDuration(nextAccum);
    if (!isOk(accumResult)) return err(accumResult.error);
    return ok(
      new RunnerState({
        ...this.props,
        status: 'running',
        pausedAccumulation: accumResult.data,
        lastPausedAt: undefined,
      }),
    );
  }

  // 一時停止中も完走を確定できるため、running と paused の両方から finished へ遷移できる。
  finish(finishTime: Duration): Result<RunnerState, AppError> {
    if (!RunnerLifecyclePolicy.allows('finish', this.props.status)) {
      return err(
        appError(
          'CONFLICT',
          `RunnerState.finish: ${this.props.performerId} は ${this.props.status} で完走確定できない (計測中または一時停止のみ可)`,
        ),
      );
    }
    return ok(
      new RunnerState({
        ...this.props,
        status: 'finished',
        finishTime,
        // 完走確定時は lastPausedAt をクリア (paused → finished 経由の整合)。
        lastPausedAt: undefined,
      }),
    );
  }

  // running / paused → forfeit。リタイア確定。reason は ForfeitResult VO で検証済み。
  forfeit(
    reason: ForfeitResult,
    finishTime: Duration,
  ): Result<RunnerState, AppError> {
    if (!RunnerLifecyclePolicy.allows('forfeit', this.props.status)) {
      return err(
        appError(
          'CONFLICT',
          `RunnerState.forfeit: ${this.props.performerId} は ${this.props.status} でリタイア確定できない (計測中または一時停止のみ可)`,
        ),
      );
    }
    return ok(
      new RunnerState({
        ...this.props,
        status: 'forfeit',
        finishTime,
        forfeitResult: reason,
        lastPausedAt: undefined,
      }),
    );
  }

  // finished / forfeit → running。誤確定取消で計測中に戻す。
  // finishTime / forfeitResult / lastPausedAt はクリアし、累計はそのまま維持する。
  revert(): Result<RunnerState, AppError> {
    if (!RunnerLifecyclePolicy.allows('revert', this.props.status)) {
      return err(
        appError(
          'CONFLICT',
          `RunnerState.revert: ${this.props.performerId} は ${this.props.status} で取消できない (確定済みのみ可)`,
        ),
      );
    }
    return ok(
      new RunnerState({
        ...this.props,
        status: 'running',
        finishTime: undefined,
        forfeitResult: undefined,
        lastPausedAt: undefined,
      }),
    );
  }

  // 完走タイム手修正。確定状態は維持し finishTime のみ差し替える。
  adjustFinishTime(finishTime: Duration): Result<RunnerState, AppError> {
    if (!RunnerLifecyclePolicy.allows('adjustFinishTime', this.props.status)) {
      return err(
        appError(
          'CONFLICT',
          `RunnerState.adjustFinishTime: ${this.props.performerId} は ${this.props.status} で手修正できない (完走確定後のみ可)`,
        ),
      );
    }
    return ok(new RunnerState({ ...this.props, finishTime }));
  }

  // 個別走者の経過秒を算出する。anchor / correction は Run 集約から渡される共通値。
  // notStarted: 0
  // running: (now - anchor)/1s - pausedAccum + correction
  // paused: (lastPausedAt - anchor)/1s - pausedAccum + correction (lastPausedAt 凍結)
  // finished / forfeit: finishTime (フリーズ)
  elapsedAt(
    anchor: ActualStartAnchor,
    now: WallClockTime,
    correction: CorrectionOffset,
  ): Duration {
    if (this.props.status === 'notStarted') return zeroDuration();
    if (
      (this.props.status === 'finished' || this.props.status === 'forfeit') &&
      this.props.finishTime !== undefined
    ) {
      return this.props.finishTime;
    }
    const anchorMs = toEpochMs(anchor.actualStartTime);
    const referenceMs = ((): number => {
      if (this.props.status === 'paused' && this.props.lastPausedAt !== undefined) {
        return toEpochMs(this.props.lastPausedAt);
      }
      return toEpochMs(now);
    })();
    const rawSeconds = Math.floor((referenceMs - anchorMs) / 1000);
    const adjusted = rawSeconds - this.props.pausedAccumulation + correction;
    const clamped = Math.max(0, adjusted);
    const result = createDuration(clamped);
    if (!isOk(result)) {
      throw new Error(
        `RunnerState.elapsedAt: 0 クランプ後の Duration 構築が失敗 (${result.error.message})`,
      );
    }
    return result.data;
  }

  toSnapshot(): RunnerStateDTO {
    return {
      performerId: this.props.performerId,
      status: this.props.status,
      pausedAccumulationSeconds: this.props.pausedAccumulation,
      ...(this.props.lastPausedAt !== undefined
        ? { lastPausedAt: this.props.lastPausedAt }
        : {}),
      ...(this.props.finishTime !== undefined
        ? { finishTimeSeconds: this.props.finishTime }
        : {}),
      ...(this.props.forfeitResult !== undefined
        ? { forfeitResult: this.props.forfeitResult.toSnapshot() }
        : {}),
    };
  }
}
