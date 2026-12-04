import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
});

import { formatWallClockJst } from '@/bundle/dashboard/lib/operator-time-display';
import { SchedulePanelSection } from '@/bundle/dashboard/sections/schedule-panel';
import { catalog, mutationOk, progressOk, renderPanel } from '@/bundle/dashboard/sections/schedule-panel/test-helpers';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';

describe('SchedulePanelSection / row 表示', () => {
  it('予定の行だけに並び替え操作を表示する', () => {
    renderPanel(vi.fn(), { entries: [
      { gameId: 'g-1', status: 'current' },
      { gameId: 'g-2', status: 'scheduled' },
      { gameId: 'g-3', status: 'closing' },
      { gameId: 'g-4', status: 'cancelled' },
    ] });
    expect(screen.getByTestId('schedule-row-drag-g-2')).toBeTruthy();
    for (const id of ['g-1', 'g-3', 'g-4']) {
      expect(screen.queryByTestId(`schedule-row-drag-${id}`)).toBeNull();
    }
  });

  it('各 entry を row として一覧表示する (count + 順序が正しい)', () => {
    const send = vi.fn();
    renderPanel(send);
    const rows = screen.getAllByTestId(/^schedule-row-g-/);
    expect(rows).toHaveLength(3);
    expect(rows[0]?.dataset['testid']).toBe('schedule-row-g-1');
    expect(rows[1]?.dataset['testid']).toBe('schedule-row-g-2');
    expect(rows[2]?.dataset['testid']).toBe('schedule-row-g-3');
  });

  it('エントリが無い場合は空表示メッセージを出す', () => {
    const send = vi.fn();
    renderPanel(send, { entries: [] }, catalog);
    expect(screen.getByTestId('schedule-rows-empty')).toBeTruthy();
  });

  it('進行中 row には「このゲームの中止を準備」ボタンが現れ、スキップ操作は出ない', () => {
    const send = vi.fn();
    renderPanel(send);
    expect(screen.getByTestId('schedule-stop-current-g-1')).toBeTruthy();
    expect(screen.queryByTestId('schedule-skip-g-1')).toBeNull();
  });

  it('未進行 (scheduled) row にはスキップ準備だけがあり、即時切替は上部に集約される', () => {
    const send = vi.fn();
    renderPanel(send);
    expect(screen.getByTestId('schedule-skip-g-2')).toBeTruthy();
    expect(screen.queryByTestId('schedule-prefill-insert-g-2')).toBeNull();
  });

  it('プールへ戻すボタンは予定バックアップだけに表示する', () => {
    renderPanel(vi.fn(), { entries: [
      { gameId: 'g-1', status: 'scheduled' },
      { gameId: 'g-2', status: 'current', isBackup: true },
      { gameId: 'g-3', status: 'closing', isBackup: true },
      { gameId: 'g-4', status: 'finished', isBackup: true },
      { gameId: 'g-5', status: 'cancelled', isBackup: true },
      { gameId: 'g-99', status: 'scheduled', isBackup: true },
    ] });
    for (const id of ['g-1', 'g-2', 'g-3', 'g-4', 'g-5']) {
      expect(screen.queryByTestId(`schedule-return-backup-${id}`)).toBeNull();
    }
    expect(screen.getByTestId('schedule-return-backup-g-99')).toBeTruthy();
  });

  it('バックアップ由来の行には状態にかかわらずバックアップ badge を表示する', () => {
    renderPanel(vi.fn(), { entries: [
      { gameId: 'g-10', status: 'scheduled', isBackup: true },
      { gameId: 'g-11', status: 'current', isBackup: true },
      { gameId: 'g-12', status: 'closing', isBackup: true },
      { gameId: 'g-13', status: 'finished', isBackup: true },
      { gameId: 'g-14', status: 'cancelled', isBackup: true },
      { gameId: 'g-15', status: 'scheduled' },
    ] });
    for (const id of ['g-10', 'g-11', 'g-12', 'g-13', 'g-14']) {
      expect(screen.getByTestId(`schedule-row-backup-${id}`).textContent).toBe('バックアップ');
    }
    expect(screen.queryByTestId('schedule-row-backup-g-15')).toBeNull();
  });

  it('プールへの返却を取り消すと送信せず元の行へ戻る', () => {
    const send = vi.fn();
    renderPanel(send, { entries: [
      { gameId: 'g-1', status: 'current' },
      { gameId: 'g-99', status: 'scheduled', isBackup: true },
    ] });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByTestId('schedule-return-backup-g-99'));
    expect(screen.queryByTestId('schedule-row-g-99')).toBeNull();
    expect(within(screen.getByTestId('backup-row-g-99')).getByText('未反映')).toBeTruthy();
    fireEvent.click(screen.getByTestId('schedule-discard'));
    expect(screen.getByTestId('schedule-row-g-99')).toBeTruthy();
    expect(screen.queryByTestId('backup-row-g-99')).toBeNull();
    expect(screen.queryByTestId('schedule-row-uncommitted-g-99')).toBeNull();
    expect(send).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('scheduled backup のみプールへ戻す操作を pending に積み、反映時に message を送る', async () => {
    const send = vi.fn().mockResolvedValue(mutationOk);
    const panel = renderPanel(send, { entries: [
      { gameId: 'g-1', status: 'current' },
      { gameId: 'g-99', status: 'scheduled', isBackup: true },
    ] });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    expect(screen.getByTestId('schedule-return-backup-g-99')).toBeTruthy();
    expect(screen.queryByTestId('schedule-return-backup-g-1')).toBeNull();
    fireEvent.click(screen.getByTestId('schedule-return-backup-g-99'));
    expect(screen.getByTestId('schedule-pending-count').textContent).toContain('1 件');
    expect(send).not.toHaveBeenCalled();
    expect(within(screen.getByTestId('backup-row-g-99')).getByText('未反映')).toBeTruthy();
    fireEvent.click(screen.getByTestId('schedule-apply'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('schedule:returnBackup', { gameId: 'g-99' });
    });
    panel.rerender(<SchedulePanelSection sendMessage={send} liveSchedule={{ entries: [{ gameId: 'g-1', status: 'current' }] }} gameCatalog={catalog} />);
    await waitFor(() => {
      expect(within(screen.getByTestId('backup-row-g-99')).queryByText('未反映')).toBeNull();
    });
    confirm.mockRestore();
  });
});

describe('SchedulePanelSection / 即時切替', () => {
  it('上部の即時切替は 1 クリックで goTo target={gameId} commit=true を送る', async () => {
    const send = vi.fn().mockResolvedValue(progressOk);
    renderPanel(send, undefined, undefined, {
      gameId: 'g-1',
      elapsedSeconds: 0,
      status: 'finished',
    });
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
});

describe('SchedulePanelSection / 「このゲームの中止を準備」 / スキップ / 取消 (pending mode)', () => {
  it('「このゲームの中止を準備」は confirm 承認で skip(currentId) を pending に積み、配信に反映する押下で送信する', async () => {
    const send = vi.fn().mockResolvedValue(mutationOk);
    renderPanel(send);
    const spy = vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    fireEvent.click(screen.getByTestId('schedule-stop-current-g-1'));
    // pending に積まれただけで即時送信は走らない (放送事故防止の確定ステップ)。
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('schedule-apply'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('schedule:skip', { gameId: 'g-1' });
    });
    spy.mockRestore();
  });

  it('未進行 row のスキップは pending → 適用で undo なし payload を送る', async () => {
    const send = vi.fn().mockResolvedValue(mutationOk);
    renderPanel(send);
    const spy = vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    fireEvent.click(screen.getByTestId('schedule-skip-g-2'));
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('schedule-apply'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('schedule:skip', { gameId: 'g-2' });
    });
    spy.mockRestore();
  });

  it('cancelled row の「スキップ取消を準備」も pending →「配信に反映する」で undo=true を送る', async () => {
    const send = vi.fn().mockResolvedValue(mutationOk);
    const scheduleWithCancelled: LiveScheduleDTO = {
      entries: [
        { gameId: 'g-1', status: 'current' },
        { gameId: 'g-2', status: 'cancelled' },
      ],
    };
    renderPanel(send, scheduleWithCancelled, catalog);
    fireEvent.click(screen.getByTestId('schedule-unskip-g-2'));
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('schedule-apply'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('schedule:skip', {
        gameId: 'g-2',
        undo: true,
      });
    });
  });

  it('finished row では操作系ボタンは出ない (差し戻し API 未提供のため)', () => {
    const send = vi.fn();
    const scheduleWithFinished: LiveScheduleDTO = {
      entries: [
        {
          gameId: 'g-1',
          status: 'finished',
          actualStartTime: '2026-06-22T13:00:00+09:00',
          finalElapsedSeconds: 600,
        },
        { gameId: 'g-2', status: 'current' },
      ],
    };
    renderPanel(send, scheduleWithFinished, catalog);
    expect(screen.queryByTestId('schedule-skip-g-1')).toBeNull();
  });
});

describe('SchedulePanelSection / row に title と EST を表示', () => {
  it('schedule row には catalog の title が表示され title 属性 (hover) にも全文が入る', () => {
    const send = vi.fn();
    renderPanel(send);
    const titleNode = screen.getByTestId('schedule-row-title-g-2');
    expect(titleNode.textContent).toBe('Title-2');
    expect(titleNode.getAttribute('title')).toBe('Title-2');
  });

  it('カテゴリがあるとタイトルとカテゴリを行とアクセシブルなラベルに表示する', () => {
    const send = vi.fn();
    const catalogWithCategory = {
      ...catalog,
      games: catalog.games.map((game) => game.id === 'g-2'
        ? { ...game, category: 'Any% Total Easy' }
        : game),
    };
    renderPanel(send, undefined, catalogWithCategory);
    const titleNode = screen.getByTestId('schedule-row-title-g-2');
    expect(titleNode.textContent).toBe('Title-2 - Any% Total Easy');
    expect(titleNode.getAttribute('title')).toBe('Title-2 - Any% Total Easy');
    expect(screen.getByTestId('schedule-row-drag-g-2').getAttribute('aria-label'))
      .toContain('Title-2 - Any% Total Easy');
  });

  it('予定行に EST 1000 秒を 16:40 と表示する', () => {
    const send = vi.fn();
    renderPanel(send);
    // catalog の g-2 は estimateSeconds: 1000 → 16:40 (mm:ss)。
    const estNode = screen.getByTestId('schedule-row-est-g-2');
    expect(estNode.textContent).toContain('16:40');
  });

  it('カタログにないゲームは未取得タイトルを表示し内部 ID を表示しない', () => {
    const send = vi.fn();
    const scheduleWithOrphan: LiveScheduleDTO = {
      entries: [
        { gameId: 'g-orphan', status: 'scheduled' },
      ],
    };
    renderPanel(send, scheduleWithOrphan, catalog);
    const row = screen.getByTestId('schedule-row-g-orphan');
    expect(row.textContent).toContain('(タイトル未取得)');
    expect(row.textContent).not.toContain('g-orphan');
    // catalog 未登録時は EST は "-" 表示 (catalog 取得待ち / 不整合の安全表示)。
    const estNode = screen.getByTestId('schedule-row-est-g-orphan');
    expect(estNode.textContent).toContain('-');
  });
});

describe('SchedulePanelSection / Discord embed 風 3 段レイアウト (schedule row)', () => {
  it('schedule row は heading / meta / actions の 3 段に分かれ、いずれも li 直下に並ぶ', () => {
    const send = vi.fn();
    renderPanel(send);
    const row = screen.getByTestId('schedule-row-g-2');
    // 縦並びの 3 段構造 (heading: タイトル + status / meta: 補助情報 / actions: ボタン群)。
    expect(row.style.display).toBe('flex');
    expect(row.style.flexDirection).toBe('column');
    const heading = screen.getByTestId('schedule-row-heading-g-2');
    const meta = screen.getByTestId('schedule-row-meta-g-2');
    const actions = screen.getByTestId('schedule-row-actions-g-2');
    expect(heading.parentElement).toBe(row);
    expect(meta.parentElement).toBe(row);
    expect(actions.parentElement).toBe(row);
  });

  it('タイトルと状態バッジは heading 行配下にまとめられる (1 段目)', () => {
    const send = vi.fn();
    renderPanel(send);
    const heading = screen.getByTestId('schedule-row-heading-g-2');
    const titleNode = screen.getByTestId('schedule-row-title-g-2');
    expect(heading.contains(titleNode)).toBe(true);
    // 状態バッジ「予定」は heading 内に出る (要件: heading 行右端)。
    expect(heading.textContent).toContain('予定');
  });

  it('EST / 予定 / 準備 / 実 / タイムは meta 段にまとめられる (2 段目)', () => {
    const send = vi.fn();
    renderPanel(send);
    const meta = screen.getByTestId('schedule-row-meta-g-2');
    const estNode = screen.getByTestId('schedule-row-est-g-2');
    expect(meta.contains(estNode)).toBe(true);
    expect(meta.textContent).toContain('予定');
    expect(meta.textContent).toContain('準備');
    expect(meta.textContent).toContain('実');
    expect(meta.textContent).toContain('タイム');
  });

  it('アクションボタンは actions 段にまとめられる (3 段目)', () => {
    const send = vi.fn();
    renderPanel(send);
    const actions = screen.getByTestId('schedule-row-actions-g-2');
    const skipBtn = screen.getByTestId('schedule-skip-g-2');
    expect(actions.contains(skipBtn)).toBe(true);
  });

  it('schedule-rows ul は scroll コンテナ (max-height + overflow-y:auto)', () => {
    const send = vi.fn();
    renderPanel(send);
    const ul = screen.getByTestId('schedule-rows');
    expect(ul.style.overflowY).toBe('auto');
    expect(ul.style.maxHeight).not.toBe('');
  });
});

describe('SchedulePanelSection / meta 段は override を effective 値で描く', () => {
  // override は「元値不変・マーカー単存」で保持されるため、表示は effective
  // (= override ?? 既定/計算値) を出す。素値・時刻のみ・prep のみ・両方・負値 prep を固定する。
  const rowWith = (
    entry: LiveScheduleDTO['entries'][number],
  ): LiveScheduleDTO => ({ entries: [entry] });

  it('override が無い entry は素の scheduledStartTime / prepTimeSeconds を表示する', () => {
    const send = vi.fn();
    renderPanel(
      send,
      rowWith({
        gameId: 'g-2',
        status: 'scheduled',
        scheduledStartTime: '2026-06-20T14:00:00+09:00',
        prepTimeSeconds: 100,
      }),
      catalog,
    );
    const meta = screen.getByTestId('schedule-row-meta-g-2');
    expect(meta.textContent).toContain(
      `予定 ${formatWallClockJst('2026-06-20T14:00:00+09:00')}`,
    );
    expect(meta.textContent).toContain('準備 100s');
  });

  it('overrideScheduledTime があれば予定は override 時刻を表示し素値は出さない', () => {
    const send = vi.fn();
    renderPanel(
      send,
      rowWith({
        gameId: 'g-2',
        status: 'scheduled',
        scheduledStartTime: '2026-06-20T14:00:00+09:00',
        overrideScheduledTime: '2026-06-20T15:30:00+09:00',
        prepTimeSeconds: 100,
      }),
      catalog,
    );
    const meta = screen.getByTestId('schedule-row-meta-g-2');
    expect(meta.textContent).toContain(
      `予定 ${formatWallClockJst('2026-06-20T15:30:00+09:00')}`,
    );
    expect(meta.textContent).not.toContain(
      formatWallClockJst('2026-06-20T14:00:00+09:00'),
    );
    // prep は override が無いので素値のまま。
    expect(meta.textContent).toContain('準備 100s');
  });

  it('overridePrepTimeSeconds があれば準備は override 値を表示し素値は出さない', () => {
    const send = vi.fn();
    renderPanel(
      send,
      rowWith({
        gameId: 'g-2',
        status: 'scheduled',
        scheduledStartTime: '2026-06-20T14:00:00+09:00',
        prepTimeSeconds: 100,
        overridePrepTimeSeconds: 250,
      }),
      catalog,
    );
    const meta = screen.getByTestId('schedule-row-meta-g-2');
    expect(meta.textContent).toContain('準備 250s');
    expect(meta.textContent).not.toContain('準備 100s');
    // 時刻は override が無いので素値のまま。
    expect(meta.textContent).toContain(
      `予定 ${formatWallClockJst('2026-06-20T14:00:00+09:00')}`,
    );
  });

  it('時刻・準備の両方に override があれば両方とも effective 値を表示する', () => {
    const send = vi.fn();
    renderPanel(
      send,
      rowWith({
        gameId: 'g-2',
        status: 'scheduled',
        scheduledStartTime: '2026-06-20T14:00:00+09:00',
        overrideScheduledTime: '2026-06-20T15:30:00+09:00',
        prepTimeSeconds: 100,
        overridePrepTimeSeconds: 250,
      }),
      catalog,
    );
    const meta = screen.getByTestId('schedule-row-meta-g-2');
    expect(meta.textContent).toContain(
      `予定 ${formatWallClockJst('2026-06-20T15:30:00+09:00')}`,
    );
    expect(meta.textContent).toContain('準備 250s');
  });

  it('負値の overridePrepTimeSeconds (前倒し) は符号を保持して表示する', () => {
    const send = vi.fn();
    renderPanel(
      send,
      rowWith({
        gameId: 'g-2',
        status: 'scheduled',
        scheduledStartTime: '2026-06-20T14:00:00+09:00',
        prepTimeSeconds: 100,
        overridePrepTimeSeconds: -30,
      }),
      catalog,
    );
    const meta = screen.getByTestId('schedule-row-meta-g-2');
    expect(meta.textContent).toContain('準備 -30s');
  });
});

describe('SchedulePanelSection / 進行中 row sticky (上端固定)', () => {
  it('current row は position:sticky で scroll 親 (ul) 上端へ張り付く', () => {
    const send = vi.fn();
    renderPanel(send);
    const currentRow = screen.getByTestId('schedule-row-g-1');
    expect(currentRow.style.position).toBe('sticky');
    expect(currentRow.style.top).toBe('0px');
  });

  it('非 current row には sticky を当てない (通常 flow に従って scroll する)', () => {
    const send = vi.fn();
    renderPanel(send);
    const scheduledRow = screen.getByTestId('schedule-row-g-2');
    expect(scheduledRow.style.position).not.toBe('sticky');
  });

  // sticky な current/closing 行は scroll 下を流れる他 row の上に被さるため、背景が透過していると
  // 「下層 row がそのまま透けて文字が重なる」描画になる。
  // 不透明 base (palette.bg2) を背景に持つことを契約として固定する (CSSOM は hex を rgb 形式に
  // 正規化するため、palette.bg2 の rgb 表現で比較する)。
  it('sticky な current row は scroll 下 row が透けないよう palette.bg2 を不透明 base に持つ', () => {
    const send = vi.fn();
    renderPanel(send);
    const currentRow = screen.getByTestId('schedule-row-g-1');
    expect(currentRow.style.backgroundColor).toBe('rgb(23, 23, 23)');
  });

  it('sticky な current row は他 row より高い zIndex (>=2) を持つ', () => {
    const send = vi.fn();
    renderPanel(send);
    const currentRow = screen.getByTestId('schedule-row-g-1');
    const z = Number.parseInt(currentRow.style.zIndex, 10);
    expect(Number.isNaN(z)).toBe(false);
    expect(z).toBeGreaterThanOrEqual(2);
  });
});

describe('SchedulePanelSection / pending 中 row 表示', () => {
  it('skip pending 中の row には「未反映」バッジが現れる', () => {
    const send = vi.fn();
    renderPanel(send);
    const spy = vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    fireEvent.click(screen.getByTestId('schedule-skip-g-2'));
    expect(screen.getByTestId('schedule-row-uncommitted-g-2')).toBeTruthy();
    spy.mockRestore();
  });

  it('バックアップ追加 pending 中はその gameId の row が projection に出て「未反映」バッジが付く', () => {
    const send = vi.fn();
    renderPanel(send);
    fireEvent.click(screen.getByTestId('backup-append-g-99'));
    // projection で末尾に挿入された row が描画される。
    expect(screen.getByTestId('schedule-row-g-99')).toBeTruthy();
    expect(screen.getByTestId('schedule-row-uncommitted-g-99')).toBeTruthy();
    // 同 gameId は pool からは消える (二重差込防止)。
    expect(screen.queryByTestId('backup-row-g-99')).toBeNull();
  });

  it('skip pending を「変更を取り消す」と row 状態は元 (scheduled) に戻り 未反映 badge も消える', () => {
    const send = vi.fn();
    renderPanel(send);
    const spy = vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    fireEvent.click(screen.getByTestId('schedule-skip-g-2'));
    expect(screen.getByTestId('schedule-row-uncommitted-g-2')).toBeTruthy();
    fireEvent.click(screen.getByTestId('schedule-discard'));
    expect(screen.queryByTestId('schedule-row-uncommitted-g-2')).toBeNull();
    spy.mockRestore();
  });
});

describe('SchedulePanelSection / 進行状態のバッジ表示', () => {
  const NEUTRAL_BG = 'rgb(31, 31, 31)';
  const SUCCESS_BG = 'rgba(22, 163, 74, 0.18)';
  const DESTRUCTIVE_BG = 'rgba(220, 38, 38, 0.18)';
  const INFO_BG = 'rgba(59, 130, 246, 0.18)';

  const TONE_CASES: readonly {
    readonly status: LiveScheduleDTO['entries'][number]['status'];
    readonly label: string;
    readonly expectedBg: string;
  }[] = [
    { status: 'current', label: '進行中', expectedBg: INFO_BG },
    { status: 'closing', label: '計測終了・切替待ち', expectedBg: INFO_BG },
    { status: 'finished', label: '完了', expectedBg: SUCCESS_BG },
    { status: 'cancelled', label: '中止', expectedBg: DESTRUCTIVE_BG },
    { status: 'scheduled', label: '予定', expectedBg: NEUTRAL_BG },
  ];

  for (const c of TONE_CASES) {
    it(`status=${c.status} の row は Badge に tone "${c.expectedBg}" を当てる`, () => {
      const send = vi.fn();
      const single: LiveScheduleDTO = { entries: [{ gameId: 'g-1', status: c.status }] };
      renderPanel(send, single, catalog);
      const heading = screen.getByTestId('schedule-row-heading-g-1');
      const badge = within(heading).getByText(c.label);
      expect(badge.style.background).toBe(c.expectedBg);
    });
  }


});
