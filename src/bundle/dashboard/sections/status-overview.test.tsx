import type { RenderResult } from '@testing-library/react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

afterEach(() => {
  cleanup();
});

import { StatusOverviewSection } from '@/bundle/dashboard/sections/status-overview';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';

const catalog: GameCatalogDTO = {
  games: [
    {
      id: 'g-1',
      title: 'Title-1',
      estimateSeconds: 1000,
      defaultPrepSeconds: 100,
      performers: [
        { id: 'p-1', displayName: 'P1', role: 'runner' },
      ],
    },
    {
      id: 'g-2',
      title: 'Title-2',
      estimateSeconds: 1500,
      defaultPrepSeconds: 120,
      performers: [
        { id: 'p-2', displayName: 'P2', role: 'runner' },
      ],
    },
  ],
};

// jsdom の location.search を mock して debug モードを切替える。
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

describe('StatusOverviewSection / 主要 Replicant の俯瞰', () => {
  it('「いま映してるゲーム」「ゲーム一覧」だけを 1 箇所で俯瞰する', () => {
    render(
      <StatusOverviewSection
        currentGameId={{ gameId: 'g-2' }}
        gameCatalog={catalog}
      />,
    );
    const summary = screen.getByTestId('status-summary');
    expect(summary.textContent).toContain('Title-2');
    expect(summary.textContent).toContain('2 件');
  });
});

describe('StatusOverviewSection / 進行スケジュール一覧を表示しない', () => {
  // 操作できる一覧と表示が重複すると確認先が曖昧になるため、schedule-panel に集約する。
  it('「進行スケジュール」 SubArea / status-schedule list は描画しない (schedule-panel に集約)', () => {
    render(
      <StatusOverviewSection
        currentGameId={{ gameId: 'g-2' }}
        gameCatalog={catalog}
      />,
    );
    expect(screen.queryByText('進行スケジュール')).toBeNull();
    expect(screen.queryByTestId('status-schedule')).toBeNull();
    expect(screen.queryByTestId('status-schedule-empty')).toBeNull();
  });

  it('schedule entry row / heading / meta testid パターンは出さない', () => {
    render(
      <StatusOverviewSection
        currentGameId={{ gameId: 'g-2' }}
        gameCatalog={catalog}
      />,
    );
    expect(screen.queryByTestId('status-schedule-row-g-1')).toBeNull();
    expect(screen.queryByTestId('status-schedule-row-g-2')).toBeNull();
    expect(screen.queryByTestId('status-schedule-row-heading-g-1')).toBeNull();
    expect(screen.queryByTestId('status-schedule-row-heading-g-2')).toBeNull();
    expect(screen.queryByTestId('status-schedule-row-meta-g-1')).toBeNull();
    expect(screen.queryByTestId('status-schedule-row-meta-g-2')).toBeNull();
  });
});

describe('StatusOverviewSection / タイマーと走者情報を表示しない', () => {
  // 操作先が曖昧になるのを防ぐため、タイマーと走者情報は Timer panel に集約する。
  const renderRich = (): RenderResult =>
    render(
      <StatusOverviewSection
        currentGameId={{ gameId: 'g-2' }}
        gameCatalog={catalog}
      />,
    );

  it('「タイマー」ラベル (タイマー display 行) は status-summary 内に存在しない', () => {
    renderRich();
    const summary = screen.getByTestId('status-summary');
    expect(within(summary).queryByText('タイマー')).toBeNull();
    expect(summary.textContent).not.toContain('タイマー');
  });

  it('「走っている走者情報」セクション (dl 行 + Badge 行) は status-summary 内に存在しない', () => {
    renderRich();
    const summary = screen.getByTestId('status-summary');
    expect(within(summary).queryByText('走っている走者情報')).toBeNull();
    expect(summary.textContent).not.toContain('走っている走者情報');
  });

  it('「走者のゴール状況」 SubArea / status-runner-finishes table は描画しない (走者状態は Timer panel に集約)', () => {
    renderRich();
    expect(screen.queryByTestId('status-runner-finishes')).toBeNull();
    expect(screen.queryByText('走者のゴール状況')).toBeNull();
  });

  it('計測中の状態と確定タイムを表示しない', () => {
    renderRich();
    expect(screen.queryByText('計測中')).toBeNull();
    expect(screen.queryByText('確定タイム')).toBeNull();
  });
});

describe('StatusOverviewSection / GameID 完全隠蔽 (通常モード)', () => {
  it('「いま映してるゲーム」は catalog title を出し gameId 文字列は出さない', () => {
    render(
      <StatusOverviewSection
        currentGameId={{ gameId: 'g-2' }}
        gameCatalog={catalog}
      />,
    );
    const summary = screen.getByTestId('status-summary');
    expect(summary.textContent).toContain('Title-2');
    expect(summary.textContent).not.toContain('g-2');
  });

  it('catalog 未取込時は「(タイトル未取得)」を表示し gameId へ fallback しない', () => {
    render(
      <StatusOverviewSection
        currentGameId={{ gameId: 'g-2' }}
        gameCatalog={undefined}
      />,
    );
    const summary = screen.getByTestId('status-summary');
    expect(summary.textContent).toContain('(タイトル未取得)');
    expect(summary.textContent).not.toContain('g-2');
  });
});

describe('StatusOverviewSection / ?debug=1 では GameID 併記', () => {
  it('「いま映してるゲーム」は title と gameId を併記する', () => {
    const restore = setSearch('?debug=1');
    try {
      render(
        <StatusOverviewSection
          currentGameId={{ gameId: 'g-2' }}
          gameCatalog={catalog}
        />,
      );
      const summary = screen.getByTestId('status-summary');
      expect(summary.textContent).toContain('Title-2');
      expect(summary.textContent).toContain('g-2');
    } finally {
      restore();
    }
  });
});
