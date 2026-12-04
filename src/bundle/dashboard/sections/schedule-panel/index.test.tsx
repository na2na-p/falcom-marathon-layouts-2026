import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TimerDisplayDTO } from '@/application/run-observation-contract';
import { catalog, mutationOk, renderPanel } from '@/bundle/dashboard/sections/schedule-panel/test-helpers';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';

afterEach(() => {
  cleanup();
});

// 本 file は SchedulePanelSection を全体として組み上げたときに sub-component 間で初めて成立する
// 契約 (相互排他・色配色・gameId 隠蔽・transferlist 配置) を集約する。個別 sub-component の
// 単独責務は隣接 file (PendingCommitBar.test.tsx / ScheduleRow.test.tsx 等) に分担する。

describe('SchedulePanelSection / transferlist 風レイアウト (panel width=8 前提)', () => {
  it('ドラッグ開始前はプレビューを表示しない', () => {
    renderPanel(vi.fn());
    expect(screen.queryByTestId('schedule-drag-overlay')).toBeNull();
  });

  it('バックアップゲームプールとゲーム一覧 SubArea は共通の transferlist 親要素配下に並ぶ', () => {
    const send = vi.fn();
    renderPanel(send);
    const transferlist = screen.getByTestId('schedule-transferlist');
    // 左ペイン: schedule-rows ul, 右ペイン: backup-pool-rows ul の双方が同じ親内にいる。
    const backupPool = screen.getByTestId('backup-pool-rows');
    const scheduleRows = screen.getByTestId('schedule-rows');
    expect(transferlist.contains(backupPool)).toBe(true);
    expect(transferlist.contains(scheduleRows)).toBe(true);
  });

  it('transferlist 親要素は flex レイアウト (左右 2 ペインを並べる)', () => {
    const send = vi.fn();
    renderPanel(send);
    const transferlist = screen.getByTestId('schedule-transferlist');
    expect(transferlist.style.display).toBe('flex');
  });

  it('左ペインがゲーム一覧 (schedule) で右ペインがバックアップゲームプールの順に並ぶ', () => {
    const send = vi.fn();
    renderPanel(send);
    const transferlist = screen.getByTestId('schedule-transferlist');
    const scheduleRows = screen.getByTestId('schedule-rows');
    const backupPool = screen.getByTestId('backup-pool-rows');
    // 左 (1 番目の column) に schedule が、右 (2 番目の column) に backup pool が含まれる。
    const columns = Array.from(transferlist.children);
    const scheduleColIndex = columns.findIndex((c) => c.contains(scheduleRows));
    const backupColIndex = columns.findIndex((c) => c.contains(backupPool));
    expect(scheduleColIndex).toBeGreaterThanOrEqual(0);
    expect(backupColIndex).toBeGreaterThanOrEqual(0);
    expect(scheduleColIndex).toBeLessThan(backupColIndex);
  });
});

describe('SchedulePanelSection / 適用中の保留表示', () => {
  it('成功応答ごとに件数と説明と行マーカーを残りの変更だけにする', async () => {
    const first = Promise.withResolvers<typeof mutationOk>();
    const second = Promise.withResolvers<typeof mutationOk>();
    const send = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    using confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderPanel(send);
    fireEvent.click(screen.getByTestId('schedule-skip-g-2'));
    fireEvent.click(screen.getByTestId('schedule-skip-g-3'));
    expect(screen.getByTestId('schedule-pending-count').textContent).toContain('未反映の変更: 2 件');
    fireEvent.click(screen.getByTestId('schedule-apply'));
    await act(async () => { first.resolve(mutationOk); await first.promise; });
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('schedule-pending-count').textContent).toContain('未反映の変更: 1 件');
    const descriptions = screen.getByTestId('schedule-pending-descriptions');
    expect(descriptions.textContent).not.toContain('Title-2');
    expect(descriptions.textContent).toContain('Title-3');
    expect(screen.queryByTestId('schedule-row-uncommitted-g-2')).toBeNull();
    expect(screen.getByTestId('schedule-row-uncommitted-g-3')).not.toBeNull();
    expect(screen.getByTestId('schedule-apply').getAttribute('disabled')).not.toBeNull();
    expect(screen.getByTestId('schedule-discard').getAttribute('disabled')).not.toBeNull();
    await act(async () => { second.resolve(mutationOk); await second.promise; });
    expect(screen.getByTestId('schedule-pending-count').textContent).toContain('未反映の変更はありません');
  });
});

describe('SchedulePanelSection / advance 排他 (pending + mutex)', () => {
  // 「次のゲームへの切替を準備」は pending queue に積み、「配信に反映する」確定ステップを必須にする。
  const scheduleWithClosing: LiveScheduleDTO = {
    entries: [
      { gameId: 'g-1', status: 'closing' },
      { gameId: 'g-2', status: 'scheduled' },
      { gameId: 'g-3', status: 'scheduled' },
    ],
  };

  const finishedTimer: TimerDisplayDTO = {
    gameId: 'g-1',
    elapsedSeconds: 600,
    status: 'finished',
  };

  it('上部の切替準備は即送信せず pending に積み、反映で advanceFromClosing を送る', async () => {
    const send = vi.fn().mockResolvedValue(mutationOk);
    renderPanel(send, scheduleWithClosing, catalog, finishedTimer);
    fireEvent.click(screen.getByTestId('schedule-advance'));
    // 押下しただけでは Message は飛ばない (pending 確定ステップを挟む)。
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByTestId('schedule-pending-count').textContent).toContain(
      '1',
    );
    fireEvent.click(screen.getByTestId('schedule-apply'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('schedule:advanceFromClosing', {
        gameId: 'g-1',
      });
    });
  });

  it('編集系 pending (skip) を積むと上部の切替準備は disabled になる (相互排他)', () => {
    const send = vi.fn();
    renderPanel(send, scheduleWithClosing, catalog, finishedTimer);
    const spy = vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    fireEvent.click(screen.getByTestId('schedule-skip-g-2'));
    expect(
      screen
        .getByTestId('schedule-advance')
        .getAttribute('disabled'),
    ).not.toBeNull();
    spy.mockRestore();
  });

  it('advance pending を 1 件積むと上部の切替準備自身も disabled (二重 push 不能)', () => {
    const send = vi.fn();
    renderPanel(send, scheduleWithClosing, catalog, finishedTimer);
    fireEvent.click(screen.getByTestId('schedule-advance'));
    expect(
      screen
        .getByTestId('schedule-advance')
        .getAttribute('disabled'),
    ).not.toBeNull();
  });

  it('advance pending を「変更を取り消す」すれば advance を取り消せる (誤押下リカバリ)', () => {
    const send = vi.fn();
    renderPanel(send, scheduleWithClosing, catalog, finishedTimer);
    fireEvent.click(screen.getByTestId('schedule-advance'));
    expect(screen.getByTestId('schedule-pending-count').textContent).toContain(
      '1',
    );
    fireEvent.click(screen.getByTestId('schedule-discard'));
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByTestId('schedule-pending-count').textContent).toBe(
      '未反映の変更はありません',
    );
  });
});

describe('SchedulePanelSection / GameID 完全隠蔽 (?debug=1 で復活)', () => {
  // jsdom の location.search を mock して debug モードを切替える。afterEach の cleanup で
  // ?debug=1 状態が他テストへ漏れないよう、テスト末尾で必ず元に戻す。
  // jsdom の location は readonly 性が強いため、テストでは Object.defineProperty で差し替える
  // (immutable-data lint の例外として明示)。
  const setSearch = (search: string): (() => void) => {
    const original = window.location;
    // search のみ own プロパティで上書きし、他は実 location へ prototype 委譲する。
    // (jsdom の location.search は non-configurable で個別差し替え不可。class instance の spread も避ける。)
    // eslint-disable-next-line functional/immutable-data -- jsdom location は test mock 必須の境界
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: Object.create(original, {
        search: { configurable: true, value: search },
      }),
    });
    return () => {
      // eslint-disable-next-line functional/immutable-data -- jsdom location は test mock 必須の境界
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: original,
      });
    };
  };

  it('通常モードでは schedule row に gameId 文字列を露出しない', () => {
    const send = vi.fn();
    renderPanel(send);
    expect(screen.queryByTestId('schedule-row-gameid-g-1')).toBeNull();
    expect(screen.queryByTestId('schedule-row-gameid-g-2')).toBeNull();
  });

  it('通常モードでは backup pool row にも gameId 文字列は出ない', () => {
    const send = vi.fn();
    renderPanel(send);
    expect(screen.queryByTestId('backup-row-gameid-g-99')).toBeNull();
  });

  it('?debug=1 のときは schedule row / backup pool row に gameId が併記される (debug 用)', () => {
    const restore = setSearch('?debug=1');
    try {
      const send = vi.fn();
      renderPanel(send);
      expect(screen.getByTestId('schedule-row-gameid-g-2')).toBeTruthy();
      expect(screen.getByTestId('backup-row-gameid-g-99')).toBeTruthy();
    } finally {
      restore();
    }
  });
});

describe('SchedulePanelSection / 放送事故リスク別 4 色配色', () => {
  // tone は normalize 後 (primary/danger/warning/success) で色決定されるため、background-color を
  // accent token の色値で照合し「期待した tone に分類されたか」を担保する。
  // 色値は src/bundle/dashboard/lib/theme.ts の palette と同期 (一元定義の正本)。
  const danger = 'rgb(220, 38, 38)';
  const warning = 'rgb(234, 88, 12)';
  const success = 'rgb(22, 163, 74)';

  it('「スキップを準備」は danger (赤=取り返し困難)', () => {
    const send = vi.fn();
    renderPanel(send);
    const btn = screen.getByTestId('schedule-skip-g-2');
    expect(btn.style.background).toBe(danger);
  });

  it('「最初のゲームに戻す」は danger (赤=取り返し困難)', () => {
    const send = vi.fn();
    renderPanel(send);
    const btn = screen.getByTestId('quick-go-first');
    expect(btn.style.background).toBe(danger);
  });

  it('「末尾への追加を準備」は warning (橙=進行影響)', () => {
    const send = vi.fn();
    renderPanel(send);
    const btn = screen.getByTestId('backup-append-g-99');
    expect(btn.style.background).toBe(warning);
  });

  it('「このゲームへ今すぐ切り替える」は warning (橙=即時反映)', () => {
    const send = vi.fn();
    renderPanel(send);
    const btn = screen.getByTestId('schedule-immediate-go');
    expect(btn.style.background).toBe(warning);
  });

  it('cancelled row の「スキップ取消を準備」は success (緑=復元方向)', () => {
    const send = vi.fn();
    const scheduleWithCancelled: LiveScheduleDTO = {
      entries: [
        { gameId: 'g-1', status: 'current' },
        { gameId: 'g-2', status: 'cancelled' },
      ],
    };
    renderPanel(send, scheduleWithCancelled, catalog);
    const btn = screen.getByTestId('schedule-unskip-g-2');
    expect(btn.style.background).toBe(success);
  });

  it('「配信に反映する」ボタンは success (緑=確定方向)', () => {
    const send = vi.fn();
    renderPanel(send);
    const btn = screen.getByTestId('schedule-apply');
    expect(btn.style.background).toBe(success);
  });
});
