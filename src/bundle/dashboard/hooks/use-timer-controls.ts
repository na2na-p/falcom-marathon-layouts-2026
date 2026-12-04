import type { RunnerStatus } from '@/domain/run/runner-status';

// timer-control panel の「全員一斉」master shortcut button の enabled 判定だけを担う純導出 hook。
// per-runner 操作 (▶/⏸/✓/✗/編集) は走者個別の RunnerStatus から runner-row-controls で導出するため
// 本 hook の責務には含めない (関心の分離: 集約タイマー操作 vs 走者個別操作)。
// 集約 derived timerStatus が未配信 (Replicant 購読前) なら notStarted 相当として扱い、master:startAll
// 初回起動経路を温存する。

export type MasterShortcutFlags = {
  // ▶ 全員 start/resume: derived timerStatus=notStarted (初回起動) または paused (一時停止再開)。
  readonly canStartAll: boolean;
  // ↺ 全員リセット: notStarted 以外なら true (動いていない時計はリセット不要・UI ノイズ削減)。
  readonly canResetAll: boolean;
};

const effectiveStatus = (status: RunnerStatus | undefined): RunnerStatus =>
  status ?? 'notStarted';

export const useMasterShortcutFlags = (
  timerStatus: RunnerStatus | undefined,
): MasterShortcutFlags => {
  const s = effectiveStatus(timerStatus);
  return {
    canStartAll: s === 'notStarted' || s === 'paused',
    canResetAll: s !== 'notStarted',
  };
};
