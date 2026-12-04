import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { NamedReplicantCells, NamedReplicantDeclaration } from '@/test/named-replicant-store';
import { createNamedReplicantCells, createNamedReplicantDeclaration } from '@/test/named-replicant-store';

const createNodecg = (): {
  readonly replicants: NamedReplicantCells;
  readonly sendMessage: ReturnType<typeof vi.fn>;
  readonly nodecg: {
    readonly Replicant: NamedReplicantDeclaration['declare'];
    readonly sendMessage: ReturnType<typeof vi.fn>;
  };
} => {
  const replicants = createNamedReplicantCells({
    sentryClientConfig: { dsn: '', environment: '', release: '' },
    liveSchedule: {
      entries: [
        { gameId: 'g-1', status: 'current' },
        { gameId: 'g-2', status: 'scheduled' },
      ],
    },
    gameCatalog: {
      games: [
        {
          id: 'g-1',
          title: 'Title-1',
          estimateSeconds: 1000,
          defaultPrepSeconds: 100,
          performers: [{ id: 'p-1', displayName: 'P1', role: 'runner' }],
        },
        {
          id: 'g-2',
          title: 'Title-2',
          estimateSeconds: 1000,
          defaultPrepSeconds: 100,
          performers: [{ id: 'p-2', displayName: 'P2', role: 'runner' }],
        },
      ],
    },
    currentGameId: { gameId: 'g-1' },
    timerDisplay: {
      gameId: 'g-1',
      elapsedSeconds: 10,
      status: 'running',
    },
    activeRun: {
      run: {
        gameId: 'g-1',
        correctionOffsetSeconds: 0,
        anchor: { actualStartTime: '2026-06-20T13:00:00+09:00' },
        runnerStates: [
          {
            performerId: 'p-1',
            status: 'running',
            pausedAccumulationSeconds: 0,
          },
        ],
      },
    },
  });
  const sendMessage = vi.fn();
  return {
    replicants,
    sendMessage,
    nodecg: {
      Replicant: createNamedReplicantDeclaration(replicants).declare,
      sendMessage,
    },
  };
};

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('schedule entry', () => {
  it('実エントリの構成を保ち、live 更新中も下書きと計測操作を維持する', async () => {
    const fake = createNodecg();
    document.body.insertAdjacentHTML('afterbegin', '<div id="root"></div>');
    vi.stubGlobal('nodecg', fake.nodecg);
    vi.resetModules();

    await act(async () => {
      await import('@/bundle/dashboard/entries/schedule');
    });

    expect(screen.getAllByTestId('section-schedule-panel')).toHaveLength(1);
    expect(screen.getAllByTestId('section-timer-control')).toHaveLength(1);
    expect(screen.getByTestId('schedule-live-current').textContent).toContain('Title-1');
    expect(screen.getByTestId('schedule-live-next').textContent).toContain('Title-2');

    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    fireEvent.click(screen.getByTestId('schedule-skip-g-2'));
    expect(screen.getByTestId('schedule-pending-count').textContent).toContain('1 件');

    act(() => {
      fake.replicants.liveSchedule.emit({
        entries: [
          { gameId: 'g-1', status: 'current' },
          { gameId: 'g-2', status: 'scheduled' },
        ],
      });
      fake.replicants.timerDisplay.emit({
        gameId: 'g-1',
        elapsedSeconds: 11,
        status: 'running',
      });
    });

    expect(screen.getByTestId('schedule-pending-count').textContent).toContain('1 件');
    expect(screen.getByTestId('schedule-live-next').textContent).toContain('Title-2');
    expect(screen.getByTestId('timer-runner-pause-p-1').getAttribute('disabled')).toBeNull();
    fireEvent.click(screen.getByTestId('timer-runner-pause-p-1'));
    expect(fake.sendMessage).toHaveBeenCalledWith(
      'runner:pauseResume',
      { gameId: 'g-1', performerId: 'p-1', action: 'pause' },
      expect.any(Function),
    );
    confirm.mockRestore();
  });
});
