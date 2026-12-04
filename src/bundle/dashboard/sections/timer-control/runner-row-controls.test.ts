import { describe, expect, it } from 'vitest';

import type { RunnerRowView } from '@/bundle/dashboard/sections/timer-control/build-runner-views';
import { runnerRowControls } from '@/bundle/dashboard/sections/timer-control/runner-row-controls';

const view = (overrides: Partial<RunnerRowView>): RunnerRowView => ({
  id: 'p-1',
  displayName: '走者A',
  status: 'notStarted',
  confirmed: false,
  finishTimeSeconds: undefined,
  present: true,
  inCatalog: true,
  ...overrides,
});

describe('runnerRowControls', () => {
  describe('present=false (Run 未生成) は全 button disabled', () => {
    it('catalog のみで RunnerState が未生成な行は ▶/⏸/✓/✗/編集 すべて disabled', () => {
      const flags = runnerRowControls(view({ present: false }));
      expect(flags).toEqual({
        canPlay: false,
        canPause: false,
        canFinish: false,
        canForfeit: false,
        canAdjustFinishTime: false,
        canRevertConfirmation: false,
      });
    });
  });

  describe('▶ canPlay (notStarted=start / paused=resume)', () => {
    it('notStarted は true (runner:start 経路)', () => {
      expect(runnerRowControls(view({ status: 'notStarted' })).canPlay).toBe(
        true,
      );
    });

    it('paused は true (runner:pauseResume action=resume 経路)', () => {
      expect(runnerRowControls(view({ status: 'paused' })).canPlay).toBe(true);
    });

    it('running / finished / forfeit は false', () => {
      expect(runnerRowControls(view({ status: 'running' })).canPlay).toBe(
        false,
      );
      expect(runnerRowControls(view({ status: 'finished' })).canPlay).toBe(
        false,
      );
      expect(runnerRowControls(view({ status: 'forfeit' })).canPlay).toBe(
        false,
      );
    });
  });

  describe('⏸ canPause (running 中のみ)', () => {
    it('running のみ true', () => {
      expect(runnerRowControls(view({ status: 'running' })).canPause).toBe(
        true,
      );
      expect(runnerRowControls(view({ status: 'notStarted' })).canPause).toBe(
        false,
      );
      expect(runnerRowControls(view({ status: 'paused' })).canPause).toBe(
        false,
      );
      expect(runnerRowControls(view({ status: 'finished' })).canPause).toBe(
        false,
      );
      expect(runnerRowControls(view({ status: 'forfeit' })).canPause).toBe(
        false,
      );
    });
  });

  describe('✓ canFinish (paused 中も含めて enabled)', () => {
    it('running は true', () => {
      expect(runnerRowControls(view({ status: 'running' })).canFinish).toBe(
        true,
      );
    });

    it('paused も true (paused 中も完走確定経路を温存)', () => {
      expect(runnerRowControls(view({ status: 'paused' })).canFinish).toBe(
        true,
      );
    });

    it('notStarted / finished / forfeit は false', () => {
      expect(
        runnerRowControls(view({ status: 'notStarted' })).canFinish,
      ).toBe(false);
      expect(runnerRowControls(view({ status: 'finished' })).canFinish).toBe(
        false,
      );
      expect(runnerRowControls(view({ status: 'forfeit' })).canFinish).toBe(
        false,
      );
    });
  });

  describe('✗ canForfeit (paused 中も含めて enabled)', () => {
    it('running は true', () => {
      expect(runnerRowControls(view({ status: 'running' })).canForfeit).toBe(
        true,
      );
    });

    it('paused も true (paused 中もリタイア確定経路を温存)', () => {
      expect(runnerRowControls(view({ status: 'paused' })).canForfeit).toBe(
        true,
      );
    });

    it('notStarted / finished / forfeit は false', () => {
      expect(
        runnerRowControls(view({ status: 'notStarted' })).canForfeit,
      ).toBe(false);
      expect(runnerRowControls(view({ status: 'finished' })).canForfeit).toBe(
        false,
      );
      expect(runnerRowControls(view({ status: 'forfeit' })).canForfeit).toBe(
        false,
      );
    });
  });

  describe('catalog 外 (inCatalog=false) は編集のみ許可し開始/一時停止/完走/リタイアを無効化する', () => {
    it('running でも ▶/⏸/✓/✗ すべて disabled (誤操作防止)', () => {
      const flags = runnerRowControls(view({ status: 'running', inCatalog: false }));
      expect(flags.canPlay).toBe(false);
      expect(flags.canPause).toBe(false);
      expect(flags.canFinish).toBe(false);
      expect(flags.canForfeit).toBe(false);
    });

    it('paused でも ▶/✓/✗ すべて disabled', () => {
      const flags = runnerRowControls(view({ status: 'paused', inCatalog: false }));
      expect(flags.canPlay).toBe(false);
      expect(flags.canFinish).toBe(false);
      expect(flags.canForfeit).toBe(false);
    });

    it('notStarted でも ▶ は disabled', () => {
      expect(
        runnerRowControls(view({ status: 'notStarted', inCatalog: false })).canPlay,
      ).toBe(false);
    });

    it('finished (catalog 外完走済) は 編集 のみ enabled で revert 経路を残す', () => {
      const flags = runnerRowControls(view({ status: 'finished', inCatalog: false }));
      expect(flags.canRevertConfirmation).toBe(true);
      expect(flags.canPlay).toBe(false);
      expect(flags.canPause).toBe(false);
      expect(flags.canFinish).toBe(false);
      expect(flags.canForfeit).toBe(false);
    });

    it('forfeit (catalog 外リタイア済) も 編集 のみ enabled', () => {
      const flags = runnerRowControls(view({ status: 'forfeit', inCatalog: false }));
      expect(flags.canRevertConfirmation).toBe(true);
      expect(flags.canPlay).toBe(false);
      expect(flags.canForfeit).toBe(false);
    });
  });

  describe('確定取消は完走とリタイアから許可する', () => {
    it('finished は true (タイム調整 + 再計測戻し)', () => {
      expect(runnerRowControls(view({ status: 'finished' })).canRevertConfirmation).toBe(
        true,
      );
    });

    it('forfeit は true (再計測戻しのみ)', () => {
      expect(runnerRowControls(view({ status: 'forfeit' })).canRevertConfirmation).toBe(
        true,
      );
    });

    it('notStarted / running / paused は false', () => {
      expect(runnerRowControls(view({ status: 'notStarted' })).canRevertConfirmation).toBe(
        false,
      );
      expect(runnerRowControls(view({ status: 'running' })).canRevertConfirmation).toBe(
        false,
      );
      expect(runnerRowControls(view({ status: 'paused' })).canRevertConfirmation).toBe(false);
    });
  });
});
