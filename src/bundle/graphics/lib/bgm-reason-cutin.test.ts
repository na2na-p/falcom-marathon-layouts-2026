import { describe, expect, it } from 'vitest';

import { bgmReasonCutinReducer, initialBgmReasonCutinState } from '@/bundle/graphics/lib/bgm-reason-cutin';

describe('選曲理由カットインの状態遷移', () => {
  it('入場のたびに開始位置から始め、次のフレームで移動する', () => {
    const first = bgmReasonCutinReducer(initialBgmReasonCutinState, { type: 'reasonChanged', text: '旧' });
    expect(first.enteringReady).toBe(false);
    const moving = bgmReasonCutinReducer(first, { type: 'enteringFrame' });
    expect(moving.enteringReady).toBe(true);
    const leaving = bgmReasonCutinReducer(moving, { type: 'reasonChanged', text: '新' });
    expect(leaving.text).toBe('旧');
    const next = bgmReasonCutinReducer(leaving, { type: 'transitionEnded' });
    expect(next.enteringReady).toBe(false);
    expect(next.enteringCycle).toBe(first.enteringCycle + 1);
    expect(bgmReasonCutinReducer(next, { type: 'enteringFrame' }).enteringReady).toBe(true);
  });

  it('非表示から理由が来ると入場し、完了後に表示状態になる', () => {
    const entering = bgmReasonCutinReducer(initialBgmReasonCutinState, { type: 'reasonChanged', text: '理由' });
    expect(entering).toEqual({ enteringReady: false, enteringCycle: 1, phase: 'entering', text: '理由', pendingText: null });
    expect(bgmReasonCutinReducer(bgmReasonCutinReducer(entering, { type: 'enteringFrame' }), { type: 'transitionEnded' })).toEqual({ enteringReady: true, enteringCycle: 1, phase: 'shown', text: '理由', pendingText: null });
  });

  it('入場または表示中に理由が消えると、表示中の文を保って退場する', () => {
    const entering = { enteringReady: true, enteringCycle: 1, phase: 'entering', text: '理由', pendingText: null } as const;
    expect(bgmReasonCutinReducer(entering, { type: 'reasonChanged', text: null })).toEqual({ enteringReady: true, enteringCycle: 1, phase: 'leaving', text: '理由', pendingText: null });
    const shown = { enteringReady: true, enteringCycle: 1, phase: 'shown', text: '理由', pendingText: null } as const;
    expect(bgmReasonCutinReducer(shown, { type: 'reasonChanged', text: null })).toEqual({ enteringReady: true, enteringCycle: 1, phase: 'leaving', text: '理由', pendingText: null });
  });

  it('表示中に別の理由へ変わると、旧文の退場後に新文へ入場する', () => {
    const leaving = bgmReasonCutinReducer({ enteringReady: true, enteringCycle: 1, phase: 'shown', text: '旧', pendingText: null }, { type: 'reasonChanged', text: '新' });
    expect(leaving).toEqual({ enteringReady: true, enteringCycle: 1, phase: 'leaving', text: '旧', pendingText: '新' });
    expect(bgmReasonCutinReducer(leaving, { type: 'transitionEnded' })).toEqual({ enteringReady: false, enteringCycle: 2, phase: 'entering', text: '新', pendingText: null });
  });

  it('入場中に別の理由へ変わる場合も旧文を退場させる', () => {
    expect(bgmReasonCutinReducer({ enteringReady: true, enteringCycle: 1, phase: 'entering', text: '旧', pendingText: null }, { type: 'reasonChanged', text: '新' })).toEqual({ enteringReady: true, enteringCycle: 1, phase: 'leaving', text: '旧', pendingText: '新' });
  });

  it('退場中の変更は pendingText だけを更新する', () => {
    const leaving = { enteringReady: true, enteringCycle: 1, phase: 'leaving', text: '旧', pendingText: '中間' } as const;
    expect(bgmReasonCutinReducer(leaving, { type: 'reasonChanged', text: '新' })).toEqual({ enteringReady: true, enteringCycle: 1, phase: 'leaving', text: '旧', pendingText: '新' });
    expect(bgmReasonCutinReducer(leaving, { type: 'reasonChanged', text: null })).toEqual({ enteringReady: true, enteringCycle: 1, phase: 'leaving', text: '旧', pendingText: null });
  });

  it('同じ理由は状態を変えず、理由のない退場完了は非表示になる', () => {
    const shown = { enteringReady: true, enteringCycle: 1, phase: 'shown', text: '理由', pendingText: null } as const;
    expect(bgmReasonCutinReducer(shown, { type: 'reasonChanged', text: '理由' })).toBe(shown);
    const entering = { enteringReady: true, enteringCycle: 1, phase: 'entering', text: '理由', pendingText: null } as const;
    expect(bgmReasonCutinReducer(entering, { type: 'reasonChanged', text: '理由' })).toBe(entering);
    const leaving = { enteringReady: true, enteringCycle: 1, phase: 'leaving', text: '旧', pendingText: '新' } as const;
    expect(bgmReasonCutinReducer(leaving, { type: 'reasonChanged', text: '新' })).toBe(leaving);
    expect(bgmReasonCutinReducer({ enteringReady: true, enteringCycle: 1, phase: 'leaving', text: '理由', pendingText: null }, { type: 'transitionEnded' })).toEqual({ ...initialBgmReasonCutinState, enteringCycle: 1 });
  });
});
