import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
});

import { mutationOk, renderPanel } from '@/bundle/dashboard/sections/schedule-panel/test-helpers';

describe('SchedulePanelSection / 開始時刻・準備時間の上書き', () => {
  it('時刻 (yyyy-mm-dd hh:mm:ss) は JST ISO 8601 に変換して送る', async () => {
    const send = vi.fn().mockResolvedValue(mutationOk);
    renderPanel(send);
    fireEvent.change(screen.getByTestId('override-plan-gameid'), {
      target: { value: 'g-2' },
    });
    fireEvent.change(screen.getByTestId('override-plan-iso'), {
      target: { value: '2026-06-20 14:00:00' },
    });
    fireEvent.change(screen.getByTestId('override-plan-prep'), {
      target: { value: '600' },
    });
    fireEvent.click(screen.getByTestId('override-plan-submit'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('schedule:overridePlan', {
        gameId: 'g-2',
        scheduledStartTime: '2026-06-20T14:00:00+09:00',
        prepTimeSeconds: 600,
      });
    });
  });

  it.each([
    { label: '時刻', field: 'iso', value: '2026-06-20 14:00:00', payload: {
      scheduledStartTime: '2026-06-20T14:00:00+09:00',
    } },
    { label: '準備時間', field: 'prep', value: '300', payload: { prepTimeSeconds: 300 } },
  ])('$label だけ入力した場合も送る', async ({ field, value, payload }) => {
    const send = vi.fn().mockResolvedValue(mutationOk);
    renderPanel(send);
    fireEvent.change(screen.getByTestId('override-plan-gameid'), {
      target: { value: 'g-2' },
    });
    fireEvent.change(screen.getByTestId(`override-plan-${field}`), { target: { value } });
    fireEvent.click(screen.getByTestId('override-plan-submit'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('schedule:overridePlan', {
        gameId: 'g-2',
        ...payload,
      });
    });
  });

  it('双方空のときは button が disabled で send は呼ばれない', () => {
    const send = vi.fn();
    renderPanel(send);
    fireEvent.change(screen.getByTestId('override-plan-gameid'), {
      target: { value: 'g-2' },
    });
    expect(screen.getByTestId('override-plan-submit').hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByTestId('override-plan-submit'));
    expect(send).not.toHaveBeenCalled();
  });

  it('開始予定時刻の形式が不正だとエラーメッセージを表示し send を呼ばない', () => {
    const send = vi.fn();
    renderPanel(send);
    fireEvent.change(screen.getByTestId('override-plan-gameid'), {
      target: { value: 'g-2' },
    });
    fireEvent.change(screen.getByTestId('override-plan-iso'), {
      target: { value: 'not-a-date' },
    });
    fireEvent.click(screen.getByTestId('override-plan-submit'));
    expect(send).not.toHaveBeenCalled();
    const errorNode = screen.getByTestId('override-plan-iso-error');
    expect(errorNode.textContent).toContain('yyyy-mm-dd hh:mm:ss');
  });

  it('開始予定時刻の解除は scheduledStartTime: null の payload で send を呼ぶ', async () => {
    const send = vi.fn().mockResolvedValue(mutationOk);
    renderPanel(send);
    fireEvent.change(screen.getByTestId('override-plan-gameid'), {
      target: { value: 'g-2' },
    });
    fireEvent.click(screen.getByTestId('override-plan-iso-clear'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('schedule:overridePlan', {
        gameId: 'g-2',
        scheduledStartTime: null,
      });
    });
  });

  it('準備時間の解除は prepTimeSeconds: null の payload で send を呼ぶ', async () => {
    const send = vi.fn().mockResolvedValue(mutationOk);
    renderPanel(send);
    fireEvent.change(screen.getByTestId('override-plan-gameid'), {
      target: { value: 'g-2' },
    });
    fireEvent.click(screen.getByTestId('override-plan-prep-clear'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('schedule:overridePlan', {
        gameId: 'g-2',
        prepTimeSeconds: null,
      });
    });
  });

  it('対象未選択のときは解除 button が disabled で send は呼ばれない', () => {
    const send = vi.fn();
    renderPanel(send);
    expect(screen.getByTestId('override-plan-iso-clear').hasAttribute('disabled')).toBe(true);
    expect(screen.getByTestId('override-plan-prep-clear').hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByTestId('override-plan-iso-clear'));
    fireEvent.click(screen.getByTestId('override-plan-prep-clear'));
    expect(send).not.toHaveBeenCalled();
  });

  it('エラー表示後に入力を編集するとエラーメッセージは消える', () => {
    const send = vi.fn();
    renderPanel(send);
    fireEvent.change(screen.getByTestId('override-plan-gameid'), {
      target: { value: 'g-2' },
    });
    fireEvent.change(screen.getByTestId('override-plan-iso'), {
      target: { value: 'not-a-date' },
    });
    fireEvent.click(screen.getByTestId('override-plan-submit'));
    expect(screen.getByTestId('override-plan-iso-error')).toBeTruthy();
    fireEvent.change(screen.getByTestId('override-plan-iso'), {
      target: { value: '2026-06-20 14:00:00' },
    });
    expect(screen.queryByTestId('override-plan-iso-error')).toBeNull();
  });

  it('準備時間が整数でない (例: "12abc") ときはエラー表示し send を呼ばない', () => {
    const send = vi.fn();
    renderPanel(send);
    fireEvent.change(screen.getByTestId('override-plan-gameid'), {
      target: { value: 'g-2' },
    });
    fireEvent.change(screen.getByTestId('override-plan-prep'), {
      target: { value: '12abc' },
    });
    fireEvent.click(screen.getByTestId('override-plan-submit'));
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByTestId('override-plan-prep-error')).toBeTruthy();
  });

  it('準備時間は負値 (前倒し) を整数として受理して送る', async () => {
    const send = vi.fn().mockResolvedValue(mutationOk);
    renderPanel(send);
    fireEvent.change(screen.getByTestId('override-plan-gameid'), {
      target: { value: 'g-2' },
    });
    fireEvent.change(screen.getByTestId('override-plan-prep'), {
      target: { value: '-30' },
    });
    fireEvent.click(screen.getByTestId('override-plan-submit'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('schedule:overridePlan', {
        gameId: 'g-2',
        prepTimeSeconds: -30,
      });
    });
  });

  it('準備時間のエラー表示後に入力を編集するとエラーメッセージは消える', () => {
    const send = vi.fn();
    renderPanel(send);
    fireEvent.change(screen.getByTestId('override-plan-gameid'), {
      target: { value: 'g-2' },
    });
    fireEvent.change(screen.getByTestId('override-plan-prep'), {
      target: { value: '12abc' },
    });
    fireEvent.click(screen.getByTestId('override-plan-submit'));
    expect(screen.getByTestId('override-plan-prep-error')).toBeTruthy();
    fireEvent.change(screen.getByTestId('override-plan-prep'), {
      target: { value: '300' },
    });
    expect(screen.queryByTestId('override-plan-prep-error')).toBeNull();
  });
});
