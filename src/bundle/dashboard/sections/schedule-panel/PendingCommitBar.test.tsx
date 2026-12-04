import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
});

import { mutationOk, renderPanel } from '@/bundle/dashboard/sections/schedule-panel/test-helpers';

describe('SchedulePanelSection / pending commit バー (配信に反映する/変更を取り消す)', () => {
  it('初期状態は「未反映の変更はありません」表示で 配信に反映する/変更を取り消す はどちらも disabled', () => {
    const send = vi.fn();
    renderPanel(send);
    const label = screen.getByTestId('schedule-pending-count');
    expect(label.textContent).toBe('未反映の変更はありません');
    const apply = screen.getByTestId('schedule-apply');
    const discard = screen.getByTestId('schedule-discard');
    expect(apply.getAttribute('disabled')).not.toBeNull();
    expect(discard.getAttribute('disabled')).not.toBeNull();
  });

  it('編集操作 (バックアップ追加) を 1 件積むと「未反映の変更: 1 件」表示+反映/取消が有効化される', () => {
    const send = vi.fn();
    renderPanel(send);
    fireEvent.click(screen.getByTestId('backup-append-g-99'));
    const label = screen.getByTestId('schedule-pending-count');
    expect(label.textContent).toContain('1');
    const apply = screen.getByTestId('schedule-apply');
    const discard = screen.getByTestId('schedule-discard');
    expect(apply.getAttribute('disabled')).toBeNull();
    expect(discard.getAttribute('disabled')).toBeNull();
    expect(apply.textContent).toContain('配信に反映する (1 件)');
    expect(screen.getByTestId('schedule-pending-discard-note').textContent).toContain(
      'すでに配信に反映した変更は元に戻りません',
    );
  });

  it('「変更を取り消す」押下で pending は全消しされ送信は走らない', () => {
    const send = vi.fn();
    renderPanel(send);
    fireEvent.click(screen.getByTestId('backup-append-g-99'));
    expect(
      screen.getByTestId('schedule-discard').getAttribute('disabled'),
    ).toBeNull();
    fireEvent.click(screen.getByTestId('schedule-discard'));
    expect(send).not.toHaveBeenCalled();
    const label = screen.getByTestId('schedule-pending-count');
    expect(label.textContent).toBe('未反映の変更はありません');
  });

  it('複数 pending (スキップ + バックアップ追加) を 適用 すると queue 順に Message を送る', async () => {
    const send = vi.fn().mockResolvedValue(mutationOk);
    renderPanel(send);
    const spy = vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    fireEvent.click(screen.getByTestId('schedule-skip-g-2'));
    fireEvent.click(screen.getByTestId('backup-append-g-99'));
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('schedule-apply'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledTimes(2);
    });
    expect(send.mock.calls[0]).toEqual(['schedule:skip', { gameId: 'g-2' }]);
    // skip は entry の status のみ書き換えるため projection 長さは変わらず (3)、
    // バックアップ末尾追加は position=3 で queue される。
    expect(send.mock.calls[1]).toEqual([
      'schedule:insertBackup',
      { gameId: 'g-99', position: 3 },
    ]);
    spy.mockRestore();
  });

  it('適用の成功完了後は pending カウンタが 0 に戻り 破棄/適用 が disabled へ', async () => {
    const send = vi.fn().mockResolvedValue(mutationOk);
    renderPanel(send);
    fireEvent.click(screen.getByTestId('backup-append-g-99'));
    fireEvent.click(screen.getByTestId('schedule-apply'));
    await waitFor(() => {
      expect(screen.getByTestId('schedule-pending-count').textContent).toBe('未反映の変更はありません');
    });
    expect(screen.getByTestId('schedule-apply').getAttribute('disabled')).not.toBeNull();
    expect(screen.getByTestId('schedule-discard').getAttribute('disabled')).not.toBeNull();
  });

  it('適用の実行中 (ack 待ち) は 破棄 ボタンを無効化し discard と commit の競合を防ぐ', () => {
    // ack が返らない間は適用中フラグが立ち続けるため、破棄押下を構造的に封じる。
    const send = vi.fn().mockReturnValue(new Promise<never>(() => undefined));
    renderPanel(send);
    fireEvent.click(screen.getByTestId('backup-append-g-99'));
    fireEvent.click(screen.getByTestId('schedule-apply'));
    expect(
      screen.getByTestId('schedule-discard').getAttribute('disabled'),
    ).not.toBeNull();
  });
});
