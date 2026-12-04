import type { RenderResult } from '@testing-library/react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RunnerList } from '@/bundle/dashboard/sections/timer-control/RunnerList';
import type { RunnerRowView } from '@/bundle/dashboard/sections/timer-control/build-runner-views';

afterEach(() => {
  cleanup();
});

const renderList = (runners: readonly RunnerRowView[]): RenderResult =>
  render(
    <RunnerList
      runners={runners}
      formResets={{}}
      onPlay={vi.fn()}
      onPause={vi.fn()}
      onFinish={vi.fn()}
      onForfeit={vi.fn()}
      onEditAdjust={vi.fn()}
      onEditRevert={vi.fn()}
      rowInFlight={false}
      noTarget={false}
    />,
  );

describe('RunnerList', () => {
  it('runners が空のとき timer-runners-empty メッセージを出す (リスト本体は出ない)', () => {
    renderList([]);
    expect(screen.getByTestId('timer-runners-empty')).toBeTruthy();
    expect(screen.queryByTestId('timer-runners')).toBeNull();
  });

  it('runners が居るとき timer-runners <ul> に各 runner row を並べる', () => {
    renderList([
      {
        id: 'p-1',
        displayName: '走者A',
        status: 'running',
        confirmed: false,
        finishTimeSeconds: undefined,
        present: true,
        inCatalog: true,
      },
      {
        id: 'p-2',
        displayName: '走者B',
        status: 'finished',
        confirmed: true,
        finishTimeSeconds: 1234,
        present: true,
        inCatalog: true,
      },
    ]);
    const list = screen.getByTestId('timer-runners');
    expect(list.querySelectorAll(':scope > li')).toHaveLength(2);
    expect(screen.getByTestId('timer-runner-p-1')).toBeTruthy();
    expect(screen.getByTestId('timer-runner-p-2')).toBeTruthy();
  });

  it('単走 (走者 1 人) も並走と同一レイアウトで row を 1 行だけ並べる', () => {
    renderList([
      {
        id: 'p-solo',
        displayName: 'ソロ走者',
        status: 'running',
        confirmed: false,
        finishTimeSeconds: undefined,
        present: true,
        inCatalog: true,
      },
    ]);
    const list = screen.getByTestId('timer-runners');
    expect(list.querySelectorAll(':scope > li')).toHaveLength(1);
    expect(screen.getByTestId('timer-runner-p-solo')).toBeTruthy();
  });
});
