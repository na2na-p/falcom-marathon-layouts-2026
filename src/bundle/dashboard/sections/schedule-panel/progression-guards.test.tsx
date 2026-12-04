import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TimerDisplayDTO } from '@/application/run-observation-contract';
import { SchedulePanelSection } from '@/bundle/dashboard/sections/schedule-panel';
import type { progressOk } from '@/bundle/dashboard/sections/schedule-panel/test-helpers';
import { catalog, mutationOk, renderPanel } from '@/bundle/dashboard/sections/schedule-panel/test-helpers';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import { appError } from '@/domain/shared/app-error';
import { err } from '@/domain/shared/result';

afterEach(() => {
  cleanup();
});

const closingSchedule: LiveScheduleDTO = {
  entries: [
    { gameId: 'g-1', status: 'closing' },
    { gameId: 'g-2', status: 'scheduled' },
  ],
};

const timerFor = (gameId: string, status: TimerDisplayDTO['status']): TimerDisplayDTO => ({
  gameId,
  elapsedSeconds: 0,
  status,
});

describe('SchedulePanelSection / 配信進行の操作境界', () => {
  it.each([
    ['計測状態がない', undefined],
    ['別ゲームの計測状態しかない', timerFor('g-2', 'finished')],
  ])('current があり%s場合は即時切替と最初へ戻すを止める', (_label, timerDisplay) => {
    renderPanel(vi.fn(), undefined, undefined, timerDisplay);
    fireEvent.change(screen.getByTestId('schedule-immediate-game'), {
      target: { value: 'g-2' },
    });

    expect(screen.getByTestId('schedule-immediate-go').getAttribute('disabled')).not.toBeNull();
    expect(screen.getByTestId('quick-go-first').getAttribute('disabled')).not.toBeNull();
    expect(screen.getByTestId('schedule-immediate-reason').textContent).toContain(
      '現在のゲームの計測状態を確認できません',
    );
  });

  it('現在のゲームがない初期予定ではタイマー表示がなくても予定ゲームを選択できる', async () => {
    const initialSchedule: LiveScheduleDTO = {
      entries: [
        { gameId: 'g-1', status: 'scheduled' },
        { gameId: 'g-2', status: 'scheduled' },
      ],
    };
    const send = vi.fn().mockResolvedValue(mutationOk);
    renderPanel(send, initialSchedule, catalog);
    fireEvent.change(screen.getByTestId('schedule-immediate-game'), {
      target: { value: 'g-2' },
    });
    fireEvent.click(screen.getByTestId('schedule-immediate-go'));

    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('schedule:goTo', {
        target: { gameId: 'g-2' },
        commit: true,
      });
    });
  });

  it('current のままでは計測完了表示でも切替を準備できない', () => {
    renderPanel(vi.fn(), undefined, undefined, timerFor('g-1', 'finished'));

    expect(screen.getByTestId('schedule-advance').getAttribute('disabled')).not.toBeNull();
    expect(screen.getByTestId('schedule-advance-reason').textContent).toContain(
      '計測終了・切替待ち',
    );
  });

  it('closing でも計測中は切替を準備できない', () => {
    renderPanel(vi.fn(), closingSchedule, catalog, timerFor('g-1', 'running'));

    expect(screen.getByTestId('schedule-advance').getAttribute('disabled')).not.toBeNull();
    expect(screen.getByTestId('schedule-advance-reason').textContent).toContain(
      '計測を完了',
    );
  });

  it('通常の未反映変更がある間は即時切替・予定上書き・最初へ戻すをすべて止める', () => {
    const send = vi.fn();
    renderPanel(send, undefined, undefined, timerFor('g-1', 'finished'));
    fireEvent.change(screen.getByTestId('schedule-immediate-game'), {
      target: { value: 'g-3' },
    });
    fireEvent.change(screen.getByTestId('override-plan-gameid'), {
      target: { value: 'g-2' },
    });
    fireEvent.change(screen.getByTestId('override-plan-prep'), {
      target: { value: '300' },
    });
    expect(screen.getByTestId('schedule-immediate-go').getAttribute('disabled')).toBeNull();
    expect(screen.getByTestId('override-plan-submit').getAttribute('disabled')).toBeNull();
    expect(screen.getByTestId('quick-go-first').getAttribute('disabled')).toBeNull();

    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    fireEvent.click(screen.getByTestId('schedule-skip-g-2'));

    expect(screen.getByTestId('schedule-immediate-go').getAttribute('disabled')).not.toBeNull();
    expect(screen.getByTestId('override-plan-submit').getAttribute('disabled')).not.toBeNull();
    expect(screen.getByTestId('quick-go-first').getAttribute('disabled')).not.toBeNull();
    confirm.mockRestore();
  });

  it('未反映の予定変更があっても上部の「次」は live の予定を表示し続ける', () => {
    const send = vi.fn();
    renderPanel(send);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    fireEvent.click(screen.getByTestId('schedule-skip-g-2'));

    expect(screen.getByTestId('schedule-live-next').textContent).toContain('Title-2');
    expect(screen.getByTestId('schedule-row-g-2').textContent).toContain('中止');
    confirm.mockRestore();
  });

  it('即時切替の応答待ち中は予定編集を止める', async () => {
    const deferred = new Promise<typeof progressOk>(() => undefined);
    const send = vi.fn(() => deferred);
    renderPanel(send, undefined, undefined, timerFor('g-1', 'finished'));
    fireEvent.change(screen.getByTestId('schedule-immediate-game'), {
      target: { value: 'g-2' },
    });
    expect(screen.getByTestId('backup-append-g-99').getAttribute('disabled')).toBeNull();
    fireEvent.click(screen.getByTestId('schedule-immediate-go'));

    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('schedule:goTo', {
        target: { gameId: 'g-2' },
        commit: true,
      });
    });
    expect(screen.getByTestId('backup-append-g-99').getAttribute('disabled')).not.toBeNull();
  });

  it('切替を準備してから反映の応答を待つ間は予定編集を止める', async () => {
    const send = vi.fn(() => new Promise<typeof mutationOk>(() => undefined));
    renderPanel(send, closingSchedule, catalog, timerFor('g-1', 'finished'));

    expect(screen.getByTestId('backup-append-g-99').getAttribute('disabled')).toBeNull();
    expect(screen.getByTestId('schedule-advance').getAttribute('disabled')).toBeNull();
    fireEvent.click(screen.getByTestId('schedule-advance'));
    expect(screen.getByTestId('backup-append-g-99').getAttribute('disabled')).not.toBeNull();

    fireEvent.click(screen.getByTestId('schedule-apply'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('schedule:advanceFromClosing', { gameId: 'g-1' });
    });
    expect(screen.getByTestId('backup-append-g-99').getAttribute('disabled')).not.toBeNull();
  });

  it('切替準備後に live が closing でなくなれば反映を止め、変更は取り消せる', () => {
    const send = vi.fn().mockResolvedValue(mutationOk);
    const rendered = render(
      <SchedulePanelSection
        sendMessage={send}
        liveSchedule={closingSchedule}
        gameCatalog={catalog}
        timerDisplay={timerFor('g-1', 'finished')}
      />,
    );
    fireEvent.click(screen.getByTestId('schedule-advance'));
    rendered.rerender(
      <SchedulePanelSection
        sendMessage={send}
        liveSchedule={{
          entries: [
            { gameId: 'g-1', status: 'current' },
            { gameId: 'g-2', status: 'scheduled' },
          ],
        }}
        gameCatalog={catalog}
        timerDisplay={timerFor('g-1', 'finished')}
      />,
    );
    expect(screen.getByTestId('schedule-apply').getAttribute('disabled')).not.toBeNull();
    expect(screen.getByTestId('schedule-pending-bar').textContent).toContain(
      '計測に戻ったため切替を反映できません。準備した変更を取り消してください',
    );
    fireEvent.click(screen.getByTestId('schedule-discard'));
    expect(screen.getByTestId('schedule-pending-count').textContent).toContain(
      '未反映の変更はありません',
    );
  });

  it.each([
    ['計測中へ戻った', timerFor('g-1', 'running')],
    ['計測状態がなくなった', undefined],
    ['別ゲームの計測状態になった', timerFor('g-2', 'finished')],
  ])('切替準備後に%s場合は表示と実際の反映を止め、下書きを残す', (_label, timerDisplay) => {
    const send = vi.fn().mockResolvedValue(mutationOk);
    const rendered = render(
      <SchedulePanelSection
        sendMessage={send}
        liveSchedule={closingSchedule}
        gameCatalog={catalog}
        timerDisplay={timerFor('g-1', 'finished')}
      />,
    );
    fireEvent.click(screen.getByTestId('schedule-advance'));

    rendered.rerender(
      <SchedulePanelSection
        sendMessage={send}
        liveSchedule={closingSchedule}
        gameCatalog={catalog}
        timerDisplay={timerDisplay}
      />,
    );

    const applyButton = screen.getByTestId('schedule-apply');
    expect(applyButton.getAttribute('disabled')).not.toBeNull();
    expect(screen.getByTestId('schedule-pending-blocked-reason').textContent).toContain(
      '準備した変更を取り消してください',
    );
    fireEvent.click(applyButton);
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByTestId('schedule-pending-count').textContent).toContain('1 件');
  });

  it('最終ゲームの closing は進行終了を準備してから一度だけ反映する', async () => {
    const finalSchedule: LiveScheduleDTO = {
      entries: [{ gameId: 'g-1', status: 'closing' }],
    };
    const send = vi.fn().mockResolvedValue(mutationOk);
    renderPanel(send, finalSchedule, catalog, timerFor('g-1', 'finished'));

    expect(screen.getByTestId('schedule-advance').textContent).toContain(
      'このゲームの進行終了を準備',
    );
    fireEvent.click(screen.getByTestId('schedule-advance'));
    fireEvent.click(screen.getByTestId('schedule-apply'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith('schedule:advanceFromClosing', {
        gameId: 'g-1',
      });
    });
  });

  it('2件目の反映失敗では未送信の説明だけを残し、取消の対象を明示する', async () => {
    const send = vi.fn((name: string) => Promise.resolve(
      name === 'schedule:insertBackup'
        ? err(appError('INTERNAL', '送信失敗'))
        : mutationOk,
    ));
    renderPanel(send);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    fireEvent.click(screen.getByTestId('schedule-skip-g-2'));
    fireEvent.click(screen.getByTestId('backup-append-g-99'));
    expect(screen.getByTestId('schedule-pending-descriptions').textContent).toContain(
      '「Title-2」の中止を準備',
    );
    expect(screen.getByTestId('schedule-pending-descriptions').textContent).toContain(
      '「Backup」を予定に追加する準備',
    );
    fireEvent.click(screen.getByTestId('schedule-apply'));

    await waitFor(() => {
      expect(send).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(screen.getByTestId('schedule-pending-count').textContent).toContain(
        '未反映の変更: 1 件',
      );
    });
    const pendingDescriptions = screen.getByTestId('schedule-pending-descriptions');
    expect(pendingDescriptions.children).toHaveLength(1);
    expect(pendingDescriptions.textContent).not.toContain(
      '「Title-2」の中止を準備',
    );
    expect(pendingDescriptions.textContent).toContain(
      'Backup',
    );
    expect(pendingDescriptions.textContent).toContain(
      '「Backup」を予定に追加する準備',
    );
    expect(screen.getByTestId('schedule-pending-discard-note').textContent).toContain(
      'すでに配信に反映した変更は元に戻りません',
    );
    confirm.mockRestore();
  });
});
