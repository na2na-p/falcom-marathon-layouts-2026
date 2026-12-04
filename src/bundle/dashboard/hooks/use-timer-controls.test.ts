import { describe, expect, it } from 'vitest';

import { useMasterShortcutFlags } from '@/bundle/dashboard/hooks/use-timer-controls';

// master shortcut button (▶ 全員 start/resume / ↺ 全員リセット) の enabled 判定を集約 derived
// timerStatus から導く純導出フラグ hook の契約 test。per-runner 操作 (▶/⏸/✓/✗/編集) の enabled は
// 走者個別の RunnerStatus から runner-row-controls 側で導くため、本 file の責務には含めない。

describe('useMasterShortcutFlags', () => {
  describe('canStartAll (▶ 全員)', () => {
    it('notStarted (初回起動経路) は true', () => {
      expect(useMasterShortcutFlags('notStarted').canStartAll).toBe(true);
    });

    it('paused (一時停止再開経路) は true', () => {
      expect(useMasterShortcutFlags('paused').canStartAll).toBe(true);
    });

    it('running は false (二重起動を禁ずる)', () => {
      expect(useMasterShortcutFlags('running').canStartAll).toBe(false);
    });

    it('finished / forfeit は false (確定後の全員一斉再開は再 Start 経路ではない)', () => {
      expect(useMasterShortcutFlags('finished').canStartAll).toBe(false);
      expect(useMasterShortcutFlags('forfeit').canStartAll).toBe(false);
    });

    it('timerStatus 未配信 (購読前) は notStarted 相当として true (初回起動経路を温存)', () => {
      expect(useMasterShortcutFlags(undefined).canStartAll).toBe(true);
    });
  });

  describe('canResetAll (↺ 全員)', () => {
    it('notStarted は false (動いていない時計はリセット不要・UI ノイズ削減)', () => {
      expect(useMasterShortcutFlags('notStarted').canResetAll).toBe(false);
    });

    it('running / paused / finished / forfeit は true', () => {
      expect(useMasterShortcutFlags('running').canResetAll).toBe(true);
      expect(useMasterShortcutFlags('paused').canResetAll).toBe(true);
      expect(useMasterShortcutFlags('finished').canResetAll).toBe(true);
      expect(useMasterShortcutFlags('forfeit').canResetAll).toBe(true);
    });

    it('timerStatus 未配信 (購読前) は notStarted 相当として false', () => {
      expect(useMasterShortcutFlags(undefined).canResetAll).toBe(false);
    });
  });
});
