import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SchedulePanelSection } from '@/bundle/dashboard/sections/schedule-panel';
import { catalog, mutationOk, renderPanel, schedule } from '@/bundle/dashboard/sections/schedule-panel/test-helpers';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';

afterEach(() => {
  cleanup();
});

describe('SchedulePanelSection / Backup pool 表示', () => {
  it('schedule に未配置の master catalog ゲームのみが pool row として表示される', () => {
    const send = vi.fn();
    renderPanel(send);
    // schedule に g-1/g-2/g-3 が居るので、catalog のうち g-99 のみが pool に残る。
    expect(screen.getByTestId('backup-row-g-99')).toBeTruthy();
    expect(screen.queryByTestId('backup-row-g-1')).toBeNull();
    expect(screen.queryByTestId('backup-row-g-2')).toBeNull();
    expect(screen.queryByTestId('backup-row-g-3')).toBeNull();
  });

  it('バックアップゲーム候補が空のときは「バックアップゲーム候補はありません」表示を出す', () => {
    const send = vi.fn();
    const allPlaced: LiveScheduleDTO = {
      entries: [
        { gameId: 'g-1', status: 'current' },
        { gameId: 'g-2', status: 'scheduled' },
        { gameId: 'g-3', status: 'scheduled' },
        { gameId: 'g-99', status: 'scheduled' },
      ],
    };
    renderPanel(send, allPlaced, catalog);
    expect(screen.getByTestId('backup-pool-empty')).toBeTruthy();
    expect(screen.queryByTestId('backup-pool-rows')).toBeNull();
  });

  it('catalog 未供給時はバックアップゲーム候補が空表示になる', () => {
    const send = vi.fn();
    // デフォルト引数は明示 undefined でも適用されるため、直接 SchedulePanelSection を render する。
    render(
      <SchedulePanelSection
        sendMessage={send}
        liveSchedule={schedule}
        gameCatalog={undefined}
      />,
    );
    expect(screen.getByTestId('backup-pool-empty')).toBeTruthy();
  });

  it('pool row の「末尾への追加を準備」は pending に積まれ、「配信に反映する」押下で position=entries.length の insertBackup を送る', async () => {
    const send = vi.fn().mockResolvedValue(mutationOk);
    renderPanel(send);
    fireEvent.click(screen.getByTestId('backup-append-g-99'));
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('schedule-apply'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('schedule:insertBackup', {
        gameId: 'g-99',
        position: 3,
      });
    });
  });

  it('カテゴリが未設定のバックアップ行はタイトルだけを表示する', () => {
    renderPanel(vi.fn());
    const titleNode = screen.getByTitle('Backup');
    expect(titleNode.textContent).toBe('Backup');
    expect(screen.getByTestId('backup-row-drag-g-99').getAttribute('aria-label'))
      .toContain('Backup');
  });

  it('カテゴリがあるバックアップ行はタイトルとカテゴリを表示する', () => {
    const gamesWithCategory = catalog.games.map((game) => game.id === 'g-99'
      ? { ...game, category: 'Any% Total Easy' }
      : game);
    renderPanel(vi.fn(), undefined, { ...catalog, games: gamesWithCategory });
    const titleNode = screen.getByTitle('Backup - Any% Total Easy');
    expect(titleNode.textContent).toBe('Backup - Any% Total Easy');
  });
});

describe('SchedulePanelSection / Backup pool row Discord embed 形式', () => {
  it('backup-pool-rows ul も scroll コンテナで Schedule 側と高さを揃える', () => {
    const send = vi.fn();
    renderPanel(send);
    const ul = screen.getByTestId('backup-pool-rows');
    expect(ul.style.overflowY).toBe('auto');
    expect(ul.style.maxHeight).not.toBe('');
  });

  it('backup pool row も heading / meta / actions の embed 形式に分かれる', () => {
    const send = vi.fn();
    renderPanel(send);
    const row = screen.getByTestId('backup-row-g-99');
    expect(row.style.flexDirection).toBe('column');
    const heading = screen.getByTestId('backup-row-heading-g-99');
    const meta = screen.getByTestId('backup-row-meta-g-99');
    const actions = screen.getByTestId('backup-row-actions-g-99');
    expect(heading.parentElement).toBe(row);
    expect(meta.parentElement).toBe(row);
    expect(actions.parentElement).toBe(row);
    // タイトルは heading 内に出る。
    expect(heading.textContent).toContain('Backup');
    // 「末尾への追加を準備」ボタンは actions 内。
    expect(actions.contains(screen.getByTestId('backup-append-g-99'))).toBe(true);
  });

});

describe('SchedulePanelSection / Backup pool row EST 表示', () => {
  // 配信オペレーターが本編 entry とバックアップ候補を「予測時間」軸で比較できるよう、
  // pool row も Schedule row と同じ書式 (formatElapsed) で EST を出す。
  it('backup pool row には EST が catalog の estimateSeconds 由来で表示される', () => {
    const send = vi.fn();
    renderPanel(send);
    // catalog の g-99 (Backup) は estimateSeconds: 600 → 10:00 (mm:ss)。
    const estNode = screen.getByTestId('backup-row-est-g-99');
    expect(estNode.textContent).toContain('EST');
    expect(estNode.textContent).toContain('10:00');
  });

  it('backup pool row の EST は meta 段配下に置かれる (Schedule row と同一構造)', () => {
    const send = vi.fn();
    renderPanel(send);
    const meta = screen.getByTestId('backup-row-meta-g-99');
    const estNode = screen.getByTestId('backup-row-est-g-99');
    expect(meta.contains(estNode)).toBe(true);
  });
});
