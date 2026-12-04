import type { GameId } from '@/domain/game/game-id';
import { createGameId } from '@/domain/game/game-id';
import type { PerformerId } from '@/domain/performer/performer-id';
import type { ActualStartAnchorDTO } from '@/domain/run/actual-start-anchor';
import { ActualStartAnchor } from '@/domain/run/actual-start-anchor';
import { CompletionResult } from '@/domain/run/completion-result';
import type { ConfirmedRunnerResult } from '@/domain/run/confirmed-runner-result';
import { ForfeitResult } from '@/domain/run/forfeit-result';
import type { RunnerStateDTO } from '@/domain/run/runner-state';
import { RunnerState } from '@/domain/run/runner-state';
import {
  RunnerStateList,
  type RunnerStateUpdateFailure,
} from '@/domain/run/runner-state-list';
import type { RunnerStatus } from '@/domain/run/runner-status';
import { isTerminated } from '@/domain/run/runner-status';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import { findDuplicates } from '@/domain/shared/find-duplicates';
import type { Result } from '@/domain/shared/result';
import { err, isOk, ok } from '@/domain/shared/result';
import type { CorrectionOffset } from '@/domain/time/correction-offset';
import {
  createCorrectionOffset,
  zeroCorrectionOffset,
} from '@/domain/time/correction-offset';
import type { Duration } from '@/domain/time/duration';
import { zeroDuration } from '@/domain/time/duration';
import type { WallClockTime } from '@/domain/time/wall-clock-time';

// Replicant に載せるプレーン JSON 表現。
// runnerStates は master catalog 由来で常に populate される。
// Run 集約は anchor + correctionOffset + per-runner state のみを保持する。
// derived timerStatus は Run class の getter / 共通ヘルパ computeTimerStatus で算出する (DTO には載せず SSOT を維持)。
export type RunDTO = {
  readonly gameId: string;
  readonly anchor?: ActualStartAnchorDTO;
  readonly correctionOffsetSeconds: number;
  readonly runnerStates: readonly RunnerStateDTO[];
};

type RunProps = {
  readonly gameId: GameId;
  readonly anchor: ActualStartAnchor | undefined;
  readonly correctionOffset: CorrectionOffset;
  readonly runnerStates: RunnerStateList;
};

// derived timerStatus を算出する共通ヘルパ (anchor 有無 + 走者 status 配列で決定)。
// Run class の getter timerStatus と DTO 側 (graphics / dashboard) で同一ロジックを共有する。
// anchor 未設定 / 全 notStarted: 'notStarted'
// running を含む: 'running'
// paused を含む (running なし): 'paused'
// 全走者 terminated: 'finished'
// terminated + notStarted 混在 (running / paused なし): 'paused' (計測が進んでいない凍結状態と一致)
const computeTimerStatusFromStatuses = (
  hasAnchor: boolean,
  statuses: readonly RunnerStatus[],
): RunnerStatus => {
  if (!hasAnchor) return 'notStarted';
  if (statuses.some((s) => s === 'running')) return 'running';
  if (statuses.some((s) => s === 'paused')) return 'paused';
  const hasTerminated = statuses.some((s) => isTerminated(s));
  const hasNotStarted = statuses.some((s) => s === 'notStarted');
  if (hasTerminated && hasNotStarted) return 'paused';
  if (hasTerminated) return 'finished';
  return 'notStarted';
};

// RunDTO から derived timerStatus を算出する公開ヘルパ (consumer 側で再計算不要)。
export const computeTimerStatus = (
  dto: Pick<RunDTO, 'anchor' | 'runnerStates'>,
): RunnerStatus =>
  computeTimerStatusFromStatuses(
    dto.anchor !== undefined,
    dto.runnerStates.map((rs) => rs.status),
  );

// RunnerStateList.updateById の失敗を Run 公開エラーへ変換する。対象走者不在は method 固有の
// NOT_FOUND メッセージで、transform 由来の失敗はその AppError をそのまま surface する。
const toRunnerUpdateError = (
  failure: RunnerStateUpdateFailure,
  notFoundMessage: string,
): AppError =>
  failure.kind === 'notFound'
    ? appError('NOT_FOUND', notFoundMessage)
    : failure.error;

const validateRunConsistency = (
  runners: RunnerStateList,
  anchor: ActualStartAnchor | undefined,
): Result<void, AppError> => {
  if (runners.isEmpty()) {
    return err(appError('VALIDATION', 'Run.create: 走者を 1 人以上指定する必要がある'));
  }
  const duplicates = findDuplicates(runners.toArray().map((runner) => runner.performerId));
  if (duplicates.length > 0) {
    return err(appError(
      'VALIDATION',
      `Run.create: 走者 PerformerId が集約内で重複している: ${duplicates.join(', ')}`,
    ));
  }
  if (anchor === undefined && runners.some((runner) => runner.status !== 'notStarted')) {
    return err(appError('VALIDATION', 'Run 復元失敗: 開始済みの走者にはアンカーが必要です'));
  }
  return ok(undefined);
};

// 走 (ゲーム単位) の計測を整合的に管理する Aggregate ルート。
// 走者は master catalog 由来で常に populate される。
// derived timerStatus / elapsedAt は per-runner の集約値として算出する。
// 走者コレクションの参照/差し替え/一括変換は RunnerStateList (FCC) へ委譲し、本体は走者ライフサイクルの
// ルール (遷移可否・アンカー整合・derived 値) に集中する。
export class Run {
  private constructor(private readonly props: RunProps) {}

  // 未開始の Run を生成する。master catalog 由来の runnerIds で走者を自動 populate する。
  static create(
    gameId: GameId,
    runnerIds: readonly PerformerId[],
  ): Result<Run, AppError> {
    const runnerStates = RunnerStateList.fromStates(runnerIds.map((id) => RunnerState.create(id)));
    const consistency = validateRunConsistency(runnerStates, undefined);
    if (!isOk(consistency)) return consistency;
    return ok(
      new Run({
        gameId,
        anchor: undefined,
        correctionOffset: zeroCorrectionOffset(),
        runnerStates,
      }),
    );
  }

  static reconstruct(dto: RunDTO): Result<Run, AppError> {
    const gameIdResult = createGameId(dto.gameId);
    if (!isOk(gameIdResult)) {
      return err(
        appError(
          'VALIDATION',
          `Run 復元失敗: gameId が不正 (${gameIdResult.error.message})`,
        ),
      );
    }
    const anchorResult: Result<ActualStartAnchor | undefined, AppError> =
      dto.anchor === undefined
        ? ok(undefined)
        : ActualStartAnchor.reconstruct(dto.anchor);
    if (!isOk(anchorResult)) return err(anchorResult.error);
    const correctionResult = createCorrectionOffset(dto.correctionOffsetSeconds);
    if (!isOk(correctionResult)) {
      return err(
        appError(
          'VALIDATION',
          `Run 復元失敗: correctionOffsetSeconds が不正 (${correctionResult.error.message})`,
        ),
      );
    }
    const runnerStatesResult = RunnerStateList.reconstruct(dto.runnerStates);
    if (!isOk(runnerStatesResult)) return err(runnerStatesResult.error);
    const consistency = validateRunConsistency(runnerStatesResult.data, anchorResult.data);
    if (!isOk(consistency)) return consistency;
    return ok(
      new Run({
        gameId: gameIdResult.data,
        anchor: anchorResult.data,
        correctionOffset: correctionResult.data,
        runnerStates: runnerStatesResult.data,
      }),
    );
  }

  get gameId(): GameId {
    return this.props.gameId;
  }

  get anchor(): ActualStartAnchor | undefined {
    return this.props.anchor;
  }

  get correctionOffset(): CorrectionOffset {
    return this.props.correctionOffset;
  }

  get runnerStates(): readonly RunnerState[] {
    return this.props.runnerStates.toArray();
  }

  // 集約全体の derived 状態 (RunnerStatus 5 値)。computeTimerStatusFromStatuses と同一ロジック。
  get timerStatus(): RunnerStatus {
    return computeTimerStatusFromStatuses(
      this.props.anchor !== undefined,
      this.props.runnerStates.statuses(),
    );
  }

  // 全走者 terminated 判定 (closing 自動遷移 trigger 用)。
  // anchor 未設定なら false。runner 数 0 は構造的に発生しない (Run.create で 1 以上強制) が防御。
  allRunnersTerminated(): boolean {
    if (this.props.anchor === undefined) return false;
    if (this.props.runnerStates.isEmpty()) return false;
    return this.props.runnerStates.every((rs) => rs.isTerminated);
  }

  startOrResumeAll(now: WallClockTime): Result<Run, AppError> {
    if (this.timerStatus === 'notStarted') return this.start(now);
    if (this.timerStatus === 'paused') return this.resume(now);
    return err(appError(
      'CONFLICT',
      `StartAllRunners: timerStatus=${this.timerStatus} では一斉 Start/再開 できない (notStarted/paused のみ可)`,
    ));
  }

  // タイマー起動。実開始時刻アンカーを確定し、全走者を notStarted → running 遷移させる。
  // 単走/並走は runnerStates の長さで統一的に扱う。再 Start は restart 経由 (誤スタート訂正)。
  start(now: WallClockTime): Result<Run, AppError> {
    if (this.props.anchor !== undefined) {
      return err(
        appError(
          'CONFLICT',
          'Run.start: 既にアンカーが生成済み (再 Start は restart 経由)',
        ),
      );
    }
    const anchorResult = ActualStartAnchor.create(now, now);
    if (!isOk(anchorResult)) return err(anchorResult.error);
    const startedStatesResult = this.props.runnerStates.mapAll((rs) =>
      rs.start(),
    );
    if (!isOk(startedStatesResult)) return err(startedStatesResult.error);
    return ok(
      new Run({
        ...this.props,
        anchor: anchorResult.data,
        runnerStates: startedStatesResult.data,
      }),
    );
  }

  // 走者個別 Start。当該走者を notStarted → running に遷移させる。アンカー未設定なら本走者の Start
  // 時刻でアンカーを生成する (per-runner UI でひとり目を起動した瞬間が race の基準時刻となる)。
  // 既にアンカーがある場合は当該走者のみ遷移させ、アンカーは維持する (後発走者の遅延 Start)。
  startRunner(
    performerId: PerformerId,
    now: WallClockTime,
  ): Result<Run, AppError> {
    const updated = this.props.runnerStates.updateById(performerId, (rs) =>
      rs.start(),
    );
    if (!isOk(updated)) {
      return err(
        toRunnerUpdateError(
          updated.error,
          `Run.startRunner: 走者 ${performerId} は当該走の走者ではない`,
        ),
      );
    }
    const anchorResult: Result<ActualStartAnchor, AppError> =
      this.props.anchor !== undefined
        ? ok(this.props.anchor)
        : ActualStartAnchor.create(now, now);
    if (!isOk(anchorResult)) return err(anchorResult.error);
    return ok(
      new Run({
        ...this.props,
        anchor: anchorResult.data,
        runnerStates: updated.data,
      }),
    );
  }

  // 走者個別の一時停止 (running → paused)。集約全体には波及せず当該走者のみ遷移させる。
  pauseRunner(
    performerId: PerformerId,
    now: WallClockTime,
  ): Result<Run, AppError> {
    const updated = this.props.runnerStates.updateById(performerId, (rs) =>
      rs.pause(now),
    );
    if (!isOk(updated)) {
      return err(
        toRunnerUpdateError(
          updated.error,
          `Run.pauseRunner: 走者 ${performerId} は当該走の走者ではない`,
        ),
      );
    }
    return ok(new Run({ ...this.props, runnerStates: updated.data }));
  }

  // 走者個別の再開 (paused → running)。集約全体には波及せず当該走者のみ遷移させる。
  resumeRunner(
    performerId: PerformerId,
    now: WallClockTime,
  ): Result<Run, AppError> {
    const updated = this.props.runnerStates.updateById(performerId, (rs) =>
      rs.resume(now),
    );
    if (!isOk(updated)) {
      return err(
        toRunnerUpdateError(
          updated.error,
          `Run.resumeRunner: 走者 ${performerId} は当該走の走者ではない`,
        ),
      );
    }
    return ok(new Run({ ...this.props, runnerStates: updated.data }));
  }

  confirmRunnerFinish(performerId: PerformerId, now: WallClockTime): Result<Run, AppError> {
    if (this.runnerStates.find((runner) => runner.performerId === performerId)?.status === 'finished') {
      return ok(this);
    }
    return this.finishRunner(performerId, now);
  }

  confirmRunnerForfeit(performerId: PerformerId, reason: string, now: WallClockTime): Result<Run, AppError> {
    if (this.runnerStates.find((runner) => runner.performerId === performerId)?.status === 'forfeit') {
      return ok(this);
    }
    return this.forfeitRunner(performerId, reason, now);
  }

  // 走者個別完走確定。当該走者の RunnerState を finished に遷移させる (paused からも可)。
  finishRunner(
    performerId: PerformerId,
    now: WallClockTime,
  ): Result<Run, AppError> {
    const anchor = this.props.anchor;
    const correction = this.props.correctionOffset;
    const updated = this.props.runnerStates.updateById(performerId, (rs) => {
      if (anchor === undefined) {
        return err(
          appError(
            'CONFLICT',
            'Run.finishRunner: アンカー未生成のため完走確定できない',
          ),
        );
      }
      const elapsed = rs.elapsedAt(anchor, now, correction);
      return rs.finish(elapsed);
    });
    if (!isOk(updated)) {
      return err(
        toRunnerUpdateError(
          updated.error,
          `Run.finishRunner: 走者 ${performerId} は当該走の走者ではない`,
        ),
      );
    }
    return ok(new Run({ ...this.props, runnerStates: updated.data }));
  }

  // 走者個別リタイア確定。reason 文字列で ForfeitResult VO を内部生成し、当該走者を forfeit に遷移させる。
  forfeitRunner(
    performerId: PerformerId,
    reason: string,
    now: WallClockTime,
  ): Result<Run, AppError> {
    const anchor = this.props.anchor;
    const correction = this.props.correctionOffset;
    const updated = this.props.runnerStates.updateById(performerId, (rs) => {
      if (anchor === undefined) {
        return err(
          appError(
            'CONFLICT',
            'Run.forfeitRunner: アンカー未生成のためリタイア確定できない',
          ),
        );
      }
      const reasonResult = ForfeitResult.create(reason);
      if (!isOk(reasonResult)) return err(reasonResult.error);
      const elapsed = rs.elapsedAt(anchor, now, correction);
      return rs.forfeit(reasonResult.data, elapsed);
    });
    if (!isOk(updated)) {
      return err(
        toRunnerUpdateError(
          updated.error,
          `Run.forfeitRunner: 走者 ${performerId} は当該走の走者ではない`,
        ),
      );
    }
    return ok(new Run({ ...this.props, runnerStates: updated.data }));
  }

  // 個別走者の確定取消 (誤確定訂正)。当該走者を running に戻す。
  revertRunner(performerId: PerformerId): Result<Run, AppError> {
    const updated = this.props.runnerStates.updateById(performerId, (rs) =>
      rs.revert(),
    );
    if (!isOk(updated)) {
      return err(
        toRunnerUpdateError(
          updated.error,
          `Run.revertRunner: 走者 ${performerId} は当該走の走者ではない`,
        ),
      );
    }
    return ok(new Run({ ...this.props, runnerStates: updated.data }));
  }

  // 確定済み走者の完走タイムを手修正する (表示値の微調整・確定状態は維持)。
  adjustRunnerFinishTime(
    performerId: PerformerId,
    finishTime: Duration,
  ): Result<Run, AppError> {
    const updated = this.props.runnerStates.updateById(performerId, (rs) =>
      rs.adjustFinishTime(finishTime),
    );
    if (!isOk(updated)) {
      return err(
        toRunnerUpdateError(
          updated.error,
          `Run.adjustRunnerFinishTime: 走者 ${performerId} は当該走の走者ではない`,
        ),
      );
    }
    return ok(new Run({ ...this.props, runnerStates: updated.data }));
  }

  // 一時停止中の走者を再開する (bulk)。全 paused runner を running に遷移させる。
  // paused が 0 ならば CONFLICT (TimerStatus の遷移整合)。
  resume(now: WallClockTime): Result<Run, AppError> {
    const hasPaused = this.props.runnerStates.some(
      (rs) => rs.status === 'paused',
    );
    if (!hasPaused) {
      return err(
        appError(
          'CONFLICT',
          `Run.resume: 一時停止中の走者がいないため再開できない (timerStatus=${this.timerStatus})`,
        ),
      );
    }
    const nextStatesResult = this.props.runnerStates.mapAll((rs) =>
      rs.status === 'paused' ? rs.resume(now) : ok(rs),
    );
    if (!isOk(nextStatesResult)) return err(nextStatesResult.error);
    return ok(new Run({ ...this.props, runnerStates: nextStatesResult.data }));
  }

  // タイマーをリセットする (走者状態は notStarted に戻し、累計・補正・lastPausedAt をクリア)。
  // アンカーは破棄する (リセット = 完全初期化として再 start を許す状態に戻す)。
  reset(): Result<Run, AppError> {
    return ok(
      new Run({
        ...this.props,
        anchor: undefined,
        correctionOffset: zeroCorrectionOffset(),
        runnerStates: this.props.runnerStates.resetAll(),
      }),
    );
  }

  // 経過時間を算出する (集約 derived MainTimer 値 = per-runner max)。
  // アンカー未生成なら 0 秒。
  // 走者の elapsedAt 集約値の max を取る (paused / finished / forfeit はそれぞれフリーズ表示)。
  // 全走者 notStarted の場合は 0。
  elapsedAt(now: WallClockTime): Duration {
    if (this.props.anchor === undefined) return zeroDuration();
    if (this.props.runnerStates.isEmpty()) return zeroDuration();
    const anchor = this.props.anchor;
    const elapsedList = this.props.runnerStates
      .toArray()
      .map((rs) => rs.elapsedAt(anchor, now, this.props.correctionOffset));
    const max = elapsedList.reduce(
      (acc, cur) => (cur > acc ? cur : acc),
      zeroDuration(),
    );
    return max;
  }

  // Run の現在状態を集約間伝搬用の CompletionResult VO へ変換する。
  // anchor 未生成なら hasAnchor=false。
  // anchor 生成済みなら actualStartTime / completedAt(=now・壁時計の完了瞬間) / elapsed(now) を含み、
  // finished 走者のみを runnerResults に投影する。
  // forfeit 走者は CompletionResult.runnerResults には含めない (完走者のみ集計対象)。
  toCompletionResult(now: WallClockTime): CompletionResult {
    if (this.props.anchor === undefined) {
      return CompletionResult.withoutAnchor();
    }
    const confirmed = this.props.runnerStates
      .toArray()
      .flatMap((rs): readonly ConfirmedRunnerResult[] => {
        if (rs.status !== 'finished') return [];
        const finish = rs.finishTime;
        if (finish === undefined) {
          throw new Error(
            'Run.toCompletionResult: status=finished の RunnerState に finishTime が無い (集約内不変条件違反)',
          );
        }
        return [{ performerId: rs.performerId, finishTime: finish }];
      });
    return CompletionResult.withAnchor({
      actualStartTime: this.props.anchor.actualStartTime,
      completedAt: now,
      finalElapsed: this.elapsedAt(now),
      ...(confirmed.length > 0 ? { runnerResults: confirmed } : {}),
    });
  }

  toSnapshot(): RunDTO {
    return {
      gameId: this.props.gameId,
      correctionOffsetSeconds: this.props.correctionOffset,
      runnerStates: this.props.runnerStates.toSnapshot(),
      ...(this.props.anchor !== undefined
        ? { anchor: this.props.anchor.toSnapshot() }
        : {}),
    };
  }
}
