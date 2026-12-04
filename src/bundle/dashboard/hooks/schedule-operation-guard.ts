import type { TimerDisplayDTO } from '@/application/run-observation-contract';
import type { ScheduleGoToPayload } from '@/application/schedule-operation-contract';
import type { PendingChange } from '@/bundle/dashboard/lib/schedule-projection';
import { liveCurrentEntry } from '@/bundle/dashboard/lib/schedule-projection';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';

export type ScheduleExecutionRun =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'applying';
      readonly current: 'advance' | 'change';
    }
  | { readonly kind: 'immediate' };

export type ScheduleExecutionSnapshot = {
  readonly entries: readonly ProgressEntryDTO[];
  readonly timerDisplay: TimerDisplayDTO | undefined;
  readonly pendingChanges: readonly PendingChange[];
  readonly run: ScheduleExecutionRun;
};

export type ScheduleOperation =
  | { readonly kind: 'edit' }
  | { readonly kind: 'prepareAdvance'; readonly gameId: string }
  | { readonly kind: 'commit'; readonly owner?: 'apply' }
  | { readonly kind: 'discard' }
  | { readonly kind: 'goTo'; readonly target: ScheduleGoToPayload['target'] }
  | { readonly kind: 'override'; readonly gameId?: string };

export type ScheduleOperationDecision = {
  readonly allowed: boolean;
  readonly reason?: string;
};

const allowed: ScheduleOperationDecision = { allowed: true };

const blocked = (reason: string): ScheduleOperationDecision => ({
  allowed: false,
  reason,
});

const hasForeignRun = (
  snapshot: ScheduleExecutionSnapshot,
  owner: 'apply' | undefined,
): boolean => snapshot.run.kind !== 'idle' &&
  !(snapshot.run.kind === 'applying' && owner === 'apply');

const applying = (snapshot: ScheduleExecutionSnapshot): boolean =>
  snapshot.run.kind === 'applying';

const immediateInFlight = (snapshot: ScheduleExecutionSnapshot): boolean =>
  snapshot.run.kind === 'immediate';

const advanceInFlight = (snapshot: ScheduleExecutionSnapshot): boolean =>
  snapshot.run.kind === 'applying' && snapshot.run.current === 'advance';

const activeTimer = (timerDisplay: TimerDisplayDTO): boolean =>
  timerDisplay.status === 'running' || timerDisplay.status === 'paused';

const completedTimer = (timerDisplay: TimerDisplayDTO): boolean =>
  timerDisplay.status === 'finished' || timerDisplay.status === 'forfeit';

const advanceTargetIsSafe = (
  snapshot: ScheduleExecutionSnapshot,
  gameId: string,
): boolean => {
  const liveCurrent = liveCurrentEntry(snapshot.entries);
  return liveCurrent?.gameId === gameId &&
    liveCurrent.status === 'closing' &&
    snapshot.timerDisplay?.gameId === gameId &&
    completedTimer(snapshot.timerDisplay);
};

const immediateConflict = (
  snapshot: ScheduleExecutionSnapshot,
): ScheduleOperationDecision | undefined => {
  if (hasForeignRun(snapshot, undefined) || applying(snapshot) || immediateInFlight(snapshot)) {
    return blocked('別の操作を処理中です');
  }
  if (advanceInFlight(snapshot)) return blocked('切替を処理中です');
  if (snapshot.pendingChanges.length > 0) {
    return blocked('未反映の変更を先に配信へ反映するか、変更を取り消してください');
  }
  return undefined;
};

export const decideScheduleOperation = (
  snapshot: ScheduleExecutionSnapshot,
  operation: ScheduleOperation,
): ScheduleOperationDecision => {
  if (operation.kind === 'edit') {
    if (hasForeignRun(snapshot, undefined) || applying(snapshot) || immediateInFlight(snapshot)) {
      return blocked('別の操作を処理中です');
    }
    if (advanceInFlight(snapshot)) return blocked('切替を処理中です');
    if (snapshot.pendingChanges.some((change) => change.kind === 'advance')) {
      return blocked('切替の準備を取り消してから予定を編集してください');
    }
    return allowed;
  }

  if (operation.kind === 'discard') {
    return hasForeignRun(snapshot, undefined) || applying(snapshot) || immediateInFlight(snapshot)
      ? blocked('別の操作を処理中です')
      : allowed;
  }

  if (operation.kind === 'prepareAdvance') {
    const conflict = immediateConflict(snapshot);
    if (conflict !== undefined) return conflict;
    const liveCurrent = liveCurrentEntry(snapshot.entries);
    if (liveCurrent === undefined) return blocked('現在のゲームがありません');
    if (liveCurrent.gameId !== operation.gameId || liveCurrent.status !== 'closing') {
      return blocked('計測終了・切替待ちになるまで切替を準備できません');
    }
    if (snapshot.timerDisplay?.gameId !== liveCurrent.gameId) {
      return blocked('現在のゲームの計測状態を確認できないため切替を準備できません');
    }
    return completedTimer(snapshot.timerDisplay)
      ? allowed
      : blocked('計測を完了してから準備してください');
  }

  if (operation.kind === 'commit') {
    const owner = operation.owner;
    if (hasForeignRun(snapshot, owner)) return blocked('別の操作を処理中です');
    if (immediateInFlight(snapshot)) return blocked('別の操作を処理中です');
    if (applying(snapshot) && owner !== 'apply') return blocked('変更を配信に反映中です');
    if (advanceInFlight(snapshot)) return blocked('切替を処理中です');
    if (snapshot.pendingChanges.length === 0) return blocked('未反映の変更はありません');
    const pendingAdvance = snapshot.pendingChanges.find((change) => change.kind === 'advance');
    if (pendingAdvance !== undefined && !advanceTargetIsSafe(snapshot, pendingAdvance.gameId)) {
      return blocked('計測に戻ったため切替を反映できません。準備した変更を取り消してください');
    }
    return allowed;
  }

  const conflict = immediateConflict(snapshot);
  if (conflict !== undefined) return conflict;
  if (snapshot.entries.length === 0) return blocked('進行予定がありません');

  if (operation.kind === 'override') {
    return operation.gameId === undefined || snapshot.entries.some((entry) => entry.gameId === operation.gameId)
      ? allowed
      : blocked('選択したゲームは現在の進行予定にありません');
  }

  if (typeof operation.target !== 'string') {
    const targetGameId = operation.target.gameId;
    if (!snapshot.entries.some(
      (entry) => entry.gameId === targetGameId && entry.status === 'scheduled',
    )) {
      return blocked('選択したゲームは切替可能な予定にありません');
    }
  }
  const liveCurrent = liveCurrentEntry(snapshot.entries);
  if (liveCurrent === undefined) return allowed;
  if (snapshot.timerDisplay?.gameId !== liveCurrent.gameId) {
    return blocked('現在のゲームの計測状態を確認できません');
  }
  return activeTimer(snapshot.timerDisplay)
    ? blocked('計測中または一時停止中のため切り替えできません')
    : allowed;
};
