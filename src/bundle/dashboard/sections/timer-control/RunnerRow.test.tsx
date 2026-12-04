import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import type { Mock } from 'vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RunnerRow } from '@/bundle/dashboard/sections/timer-control/RunnerRow';
import type { RunnerRowView } from '@/bundle/dashboard/sections/timer-control/build-runner-views';

afterEach(() => {
  cleanup();
});

const make = (overrides: Partial<RunnerRowView>): RunnerRowView => ({
  id: 'p-1',
  displayName: '走者A',
  status: 'notStarted',
  confirmed: false,
  finishTimeSeconds: undefined,
  present: true,
  inCatalog: true,
  ...overrides,
});

const renderInList = (
  runner: RunnerRowView,
  overrides?: {
    readonly noTarget?: boolean;
    readonly rowInFlight?: boolean;
  },
): {
  readonly onFinish: Mock;
  readonly onForfeit: Mock;
  readonly rerenderRunner: (
    nextRunner: RunnerRowView,
  ) => void;
} => {
  const onFinish = vi.fn();
  const onForfeit = vi.fn();
  const row = (nextRunner: RunnerRowView): ReactElement => (
    <ul>
      <RunnerRow
        runner={nextRunner}
        formReset={undefined}
        onPlay={vi.fn()}
        onPause={vi.fn()}
        onFinish={onFinish}
        onForfeit={onForfeit}
        onEditAdjust={vi.fn()}
        onEditRevert={vi.fn()}
        rowInFlight={overrides?.rowInFlight ?? false}
        noTarget={overrides?.noTarget ?? false}
      />
    </ul>
  );
  // <li> は <ul> 配下を想定するため、HTML 妥当性を保つラッパに包む。
  const rendered = render(row(runner));
  return {
    onFinish,
    onForfeit,
    rerenderRunner: (nextRunner): void => {
      rendered.rerender(row(nextRunner));
    },
  };
};

describe('RunnerRow / 走者名と経過表示', () => {
  it('走者 row には displayName を表示する (英語 ID は出さない)', () => {
    renderInList(make({}));
    const row = screen.getByTestId('timer-runner-p-1');
    expect(row.textContent).toContain('走者A');
    expect(row.textContent).not.toContain('p-1');
  });

  it('完走済走者は走者名横に整形タイム (mm:ss) を表示する', () => {
    renderInList(
      make({
        status: 'finished',
        confirmed: true,
        finishTimeSeconds: 1234,
      }),
    );
    expect(
      screen.getByTestId('timer-runner-elapsed-p-1').textContent,
    ).toBe('20:34');
  });

  it('未確定走者の経過セルは空文字 (タイムを出さない)', () => {
    renderInList(make({ status: 'running' }));
    expect(
      screen.getByTestId('timer-runner-elapsed-p-1').textContent,
    ).toBe('');
  });
});

describe('RunnerRow / 走者状態 Badge の文言', () => {
  it('notStarted は「未開始」を表示し「未起動」を出さない', () => {
    renderInList(make({ status: 'notStarted' }));
    const row = screen.getByTestId('timer-runner-p-1');
    expect(row.textContent).toContain('未開始');
    expect(row.textContent).not.toContain('未起動');
  });

  it('finished は「完走」を表示し「停止」を出さない', () => {
    renderInList(
      make({ status: 'finished', confirmed: true, finishTimeSeconds: 60 }),
    );
    const row = screen.getByTestId('timer-runner-p-1');
    expect(row.textContent).toContain('完走');
    expect(row.textContent).not.toContain('停止中');
  });

  it('forfeit は「リタイア」を表示する', () => {
    renderInList(
      make({ status: 'forfeit', confirmed: true, finishTimeSeconds: 60 }),
    );
    expect(screen.getByTestId('timer-runner-p-1').textContent).toContain(
      'リタイア',
    );
  });

  it('未エントリー走者 (present=false) は「未エントリー」を表示する', () => {
    renderInList(make({ present: false }));
    expect(screen.getByTestId('timer-runner-p-1').textContent).toContain(
      '未エントリー',
    );
  });
});

describe('RunnerRow / 5 button (▶/⏸/✓/✗/編集) が状態に依らず常時 visible', () => {
  const STATUSES: readonly RunnerRowView['status'][] = [
    'notStarted',
    'running',
    'paused',
    'finished',
    'forfeit',
  ];

  for (const status of STATUSES) {
    it(`status=${status} でも ▶/⏸/✓/✗/編集 の 5 button が DOM に存在する`, () => {
      renderInList(make({ status, confirmed: status === 'finished' || status === 'forfeit', finishTimeSeconds: status === 'finished' || status === 'forfeit' ? 60 : undefined }));
      expect(screen.getByTestId('timer-runner-play-p-1')).toBeTruthy();
      expect(screen.getByTestId('timer-runner-pause-p-1')).toBeTruthy();
      expect(screen.getByTestId('timer-runner-finish-p-1')).toBeTruthy();
      expect(screen.getByTestId('timer-runner-forfeit-p-1')).toBeTruthy();
      expect(screen.getByTestId('timer-runner-edit-p-1')).toBeTruthy();
    });
  }
});

describe('RunnerRow / 5 button の enabled 切替 (runner-row-controls の契約と整合)', () => {
  const isDisabled = (testId: string): boolean =>
    screen.getByTestId(testId).getAttribute('disabled') !== null;

  it('notStarted: ▶ enabled / ⏸ ✓ ✗ 編集 disabled', () => {
    renderInList(make({ status: 'notStarted' }));
    expect(isDisabled('timer-runner-play-p-1')).toBe(false);
    expect(isDisabled('timer-runner-pause-p-1')).toBe(true);
    expect(isDisabled('timer-runner-finish-p-1')).toBe(true);
    expect(isDisabled('timer-runner-forfeit-p-1')).toBe(true);
    expect(isDisabled('timer-runner-edit-p-1')).toBe(true);
  });

  it('running: ▶ disabled / ⏸ ✓ ✗ enabled / 編集 disabled', () => {
    renderInList(make({ status: 'running' }));
    expect(isDisabled('timer-runner-play-p-1')).toBe(true);
    expect(isDisabled('timer-runner-pause-p-1')).toBe(false);
    expect(isDisabled('timer-runner-finish-p-1')).toBe(false);
    expect(isDisabled('timer-runner-forfeit-p-1')).toBe(false);
    expect(isDisabled('timer-runner-edit-p-1')).toBe(true);
  });

  it('paused: ▶ enabled / ⏸ disabled / ✓ ✗ enabled (paused 中も完走確定経路を温存) / 編集 disabled', () => {
    renderInList(make({ status: 'paused' }));
    expect(isDisabled('timer-runner-play-p-1')).toBe(false);
    expect(isDisabled('timer-runner-pause-p-1')).toBe(true);
    expect(isDisabled('timer-runner-finish-p-1')).toBe(false);
    expect(isDisabled('timer-runner-forfeit-p-1')).toBe(false);
    expect(isDisabled('timer-runner-edit-p-1')).toBe(true);
  });

  it('finished: ▶/⏸/✓/✗ disabled / 編集 enabled (adjust + revert 入口)', () => {
    renderInList(
      make({
        status: 'finished',
        confirmed: true,
        finishTimeSeconds: 60,
      }),
    );
    expect(isDisabled('timer-runner-play-p-1')).toBe(true);
    expect(isDisabled('timer-runner-pause-p-1')).toBe(true);
    expect(isDisabled('timer-runner-finish-p-1')).toBe(true);
    expect(isDisabled('timer-runner-forfeit-p-1')).toBe(true);
    expect(isDisabled('timer-runner-edit-p-1')).toBe(false);
  });

  it('forfeit: ▶/⏸/✓/✗/タイム修正は disabled、行上の取消操作は enabled', () => {
    renderInList(
      make({
        status: 'forfeit',
        confirmed: true,
        finishTimeSeconds: 60,
      }),
    );
    expect(isDisabled('timer-runner-play-p-1')).toBe(true);
    expect(isDisabled('timer-runner-pause-p-1')).toBe(true);
    expect(isDisabled('timer-runner-finish-p-1')).toBe(true);
    expect(isDisabled('timer-runner-forfeit-p-1')).toBe(true);
    expect(isDisabled('timer-runner-edit-p-1')).toBe(true);
    expect(isDisabled('timer-runner-revert-p-1')).toBe(false);
  });

  it('catalog 外完走済走者 (inCatalog=false / status=finished) は 編集 のみ enabled (revert 経路を保証)', () => {
    renderInList(
      make({
        id: 'p-ghost',
        displayName: '走者(未登録)',
        status: 'finished',
        confirmed: true,
        finishTimeSeconds: 81,
        inCatalog: false,
      }),
    );
    expect(isDisabled('timer-runner-edit-p-ghost')).toBe(false);
    expect(isDisabled('timer-runner-play-p-ghost')).toBe(true);
  });
});

describe('RunnerRow / ⏸ ✓ ✗ の dispatch', () => {
  it('paused 中でも ✓ クリックで完走確定経路が発火する (paused→finished 許容)', () => {
    const { onFinish } = renderInList(make({ status: 'paused' }));
    fireEvent.click(screen.getByTestId('timer-runner-finish-p-1'));
    expect(onFinish).toHaveBeenCalledWith('p-1');
  });

  it('paused 中でも ✗ クリックでリタイア理由を取れる (paused→forfeit 許容)', () => {
    const { onForfeit } = renderInList(make({ status: 'paused' }));
    fireEvent.click(screen.getByTestId('timer-runner-forfeit-p-1'));
    fireEvent.change(screen.getByTestId('timer-runner-reason-p-1'), { target: { value: '機材トラブル' } });
    fireEvent.click(screen.getByText('リタイアを確定'));
    expect(onForfeit).toHaveBeenCalledWith('p-1', '機材トラブル');
  });

  it('リタイアフォームのキャンセルでは onForfeit を呼ばない', () => {
    const { onForfeit } = renderInList(make({ status: 'running' }));
    fireEvent.click(screen.getByTestId('timer-runner-forfeit-p-1'));
    fireEvent.click(screen.getByText('キャンセル'));
    expect(onForfeit).not.toHaveBeenCalled();
  });

  it('理由が空欄でも onForfeit を空文字で呼び、エラーを表示しない', () => {
    const { onForfeit } = renderInList(make({ status: 'running' }));
    fireEvent.click(screen.getByTestId('timer-runner-forfeit-p-1'));
    fireEvent.click(screen.getByText('リタイアを確定'));
    expect(onForfeit).toHaveBeenCalledWith('p-1', '');
    expect(screen.queryByRole('alert')).toBeNull();
  });

});

describe('RunnerRow / 編集 panel (adjust + revert)', () => {
  it('編集ボタン クリックで編集 panel が開く', () => {
    renderInList(
      make({ status: 'finished', confirmed: true, finishTimeSeconds: 60 }),
    );
    expect(screen.queryByTestId('timer-runner-edit-panel-p-1')).toBeNull();
    fireEvent.click(screen.getByTestId('timer-runner-edit-p-1'));
    expect(screen.getByTestId('timer-runner-edit-panel-p-1')).toBeTruthy();
  });

  it('finished のとき編集 panel にタイム調整 input と保存が出て、取消操作は行上に出る', () => {
    renderInList(
      make({ status: 'finished', confirmed: true, finishTimeSeconds: 60 }),
    );
    fireEvent.click(screen.getByTestId('timer-runner-edit-p-1'));
    expect(screen.getByTestId('timer-runner-edit-input-p-1')).toBeTruthy();
    expect(screen.getByTestId('timer-runner-edit-apply-p-1')).toBeTruthy();
    expect(screen.getByTestId('timer-runner-revert-p-1')).toBeTruthy();
  });

  it('forfeit のときは編集 panel を開かず、行上の取消操作を使える', () => {
    renderInList(
      make({ status: 'forfeit', confirmed: true, finishTimeSeconds: 60 }),
    );
    expect(screen.getByTestId('timer-runner-revert-p-1')).toBeTruthy();
    expect(screen.queryByTestId('timer-runner-edit-panel-p-1')).toBeNull();
  });

  it('閉じる クリックで panel が閉じる', () => {
    renderInList(
      make({ status: 'finished', confirmed: true, finishTimeSeconds: 60 }),
    );
    fireEvent.click(screen.getByTestId('timer-runner-edit-p-1'));
    fireEvent.click(screen.getByTestId('timer-runner-edit-close-p-1'));
    expect(screen.queryByTestId('timer-runner-edit-panel-p-1')).toBeNull();
  });

});

describe('RunnerRow / 状態遷移に応じたフォーム初期化', () => {
  it('完走から未開始を経て再び完走したとき編集フォームを閉じ、開き直すと最新タイムを表示する', () => {
    const { rerenderRunner } = renderInList(
      make({ status: 'finished', confirmed: true, finishTimeSeconds: 60 }),
    );
    fireEvent.click(screen.getByTestId('timer-runner-edit-p-1'));
    fireEvent.change(screen.getByTestId('timer-runner-edit-input-p-1'), {
      target: { value: '0:20:00' },
    });

    rerenderRunner(make({ status: 'notStarted' }));
    rerenderRunner(
      make({ status: 'finished', confirmed: true, finishTimeSeconds: 75 }),
    );

    expect(screen.queryByTestId('timer-runner-edit-panel-p-1')).toBeNull();
    fireEvent.click(screen.getByTestId('timer-runner-edit-p-1'));
    expect(
      screen.getByTestId('timer-runner-edit-input-p-1').getAttribute('value'),
    ).toBe('0:01:15');
  });

  it('リタイア理由の入力後に完走を経て計測中へ戻るとフォームを閉じ、開き直すと理由を空にする', () => {
    const { rerenderRunner } = renderInList(make({ status: 'running' }));
    fireEvent.click(screen.getByTestId('timer-runner-forfeit-p-1'));
    fireEvent.change(screen.getByTestId('timer-runner-reason-p-1'), {
      target: { value: '機材トラブル' },
    });

    rerenderRunner(
      make({ status: 'finished', confirmed: true, finishTimeSeconds: 60 }),
    );
    rerenderRunner(make({ status: 'running' }));

    expect(screen.queryByTestId('timer-runner-forfeit-form-p-1')).toBeNull();
    fireEvent.click(screen.getByTestId('timer-runner-forfeit-p-1'));
    expect(
      screen.getByTestId('timer-runner-reason-p-1').getAttribute('value'),
    ).toBe('');
  });

  it('計測中と一時停止の切り替えではリタイアフォームと入力理由を保つ', () => {
    const { rerenderRunner } = renderInList(make({ status: 'running' }));
    fireEvent.click(screen.getByTestId('timer-runner-forfeit-p-1'));
    fireEvent.change(screen.getByTestId('timer-runner-reason-p-1'), {
      target: { value: '機材トラブル' },
    });

    rerenderRunner(make({ status: 'paused' }));
    expect(screen.getByTestId('timer-runner-forfeit-form-p-1')).toBeTruthy();
    expect(
      screen.getByTestId('timer-runner-reason-p-1').getAttribute('value'),
    ).toBe('機材トラブル');

    rerenderRunner(make({ status: 'running' }));
    expect(screen.getByTestId('timer-runner-forfeit-form-p-1')).toBeTruthy();
    expect(
      screen.getByTestId('timer-runner-reason-p-1').getAttribute('value'),
    ).toBe('機材トラブル');
  });
});

describe('RunnerRow / アイコン A11y (aria-label)', () => {
  it('未開始は「計測開始」、一時停止中は「計測再開」を表示と aria-label に使う', () => {
    renderInList(make({ status: 'notStarted' }));
    const start = screen.getByTestId('timer-runner-play-p-1');
    expect(start.textContent).toBe('計測開始');
    expect(start.getAttribute('aria-label')).toBe('走者A の計測開始');
    cleanup();

    renderInList(make({ status: 'paused' }));
    const restart = screen.getByTestId('timer-runner-play-p-1');
    expect(restart.textContent).toBe('計測再開');
    expect(restart.getAttribute('aria-label')).toBe('走者A の計測再開');
  });

  it('▶/⏸/✓/✗/編集 にはそれぞれ走者名を含む aria-label が付く', () => {
    renderInList(make({ status: 'running' }));
    expect(
      screen.getByTestId('timer-runner-play-p-1').getAttribute('aria-label'),
    ).toContain('走者A');
    expect(
      screen.getByTestId('timer-runner-pause-p-1').getAttribute('aria-label'),
    ).toContain('走者A');
    expect(
      screen.getByTestId('timer-runner-finish-p-1').getAttribute('aria-label'),
    ).toContain('走者A');
    expect(
      screen.getByTestId('timer-runner-forfeit-p-1').getAttribute('aria-label'),
    ).toContain('走者A');
    expect(
      screen.getByTestId('timer-runner-edit-p-1').getAttribute('aria-label'),
    ).toContain('走者A');
  });
});
