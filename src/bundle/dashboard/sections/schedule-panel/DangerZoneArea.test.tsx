import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
});

import { progressOk, renderPanel } from '@/bundle/dashboard/sections/schedule-panel/test-helpers';

const finishedCurrentTimer = {
  gameId: 'g-1',
  elapsedSeconds: 0,
  status: 'finished' as const,
};

describe('SchedulePanelSection / DangerZoneArea「最初のゲームに戻す」', () => {
  it('確認文に記録の破棄とスキップの維持を表示する', () => {
    renderPanel(vi.fn(), undefined, undefined, finishedCurrentTimer);
    const spy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    fireEvent.click(screen.getByTestId('quick-go-first'));
    expect(spy).toHaveBeenCalledWith(expect.stringMatching(/記録タイムはすべて破棄.*スキップしたゲームはスキップのまま/));
    spy.mockRestore();
  });

  it.each([{ entries: [] }, { entries: [{ gameId: 'g-1', status: 'cancelled' as const }] }])('再開可能なゲームがない場合は理由を表示して無効にする', (schedule) => {
    renderPanel(vi.fn(), schedule);
    expect(screen.getByTestId('quick-go-first').hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('再開できるゲームがありません')).toBeTruthy();
  });

  it('完了済みゲームだけでも再開できる', () => {
    renderPanel(vi.fn(), { entries: [{ gameId: 'g-1', status: 'finished', actualStartTime: '2026-06-21T10:00:00+09:00' }] });
    expect(screen.getByTestId('quick-go-first').hasAttribute('disabled')).toBe(false);
  });

  it('confirm 承認で goTo target=first commit=true を送る', async () => {
    const send = vi.fn().mockResolvedValue(progressOk);
    renderPanel(send, undefined, undefined, finishedCurrentTimer);
    const spy = vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    fireEvent.click(screen.getByTestId('quick-go-first'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('schedule:goTo', {
        target: 'first',
        commit: true,
      });
    });
    spy.mockRestore();
  });

  it('confirm 拒否では send を呼ばない (誤押下リカバリ)', () => {
    const send = vi.fn();
    renderPanel(send, undefined, undefined, finishedCurrentTimer);
    const spy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    fireEvent.click(screen.getByTestId('quick-go-first'));
    expect(send).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
