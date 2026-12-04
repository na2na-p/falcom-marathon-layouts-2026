import type { RenderResult } from '@testing-library/react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ActiveRunDTO, CurrentGameIdDTO, TimerDisplayDTO } from '@/application/run-observation-contract';
import type { RunnerResultMutationResult } from '@/application/runner-timing-contract';
import { TimerControlSection } from '@/bundle/dashboard/sections/timer-control';
import {
  baseActiveRun,
  baseCatalog,
  baseCurrent,
  baseTimer,
  okTimer,
  soloActiveRun,
  soloCatalog,
} from '@/bundle/dashboard/sections/timer-control/test-helpers';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';
import { createMessageTransportMock } from '@/test/message-transport-mock';

afterEach(() => {
  cleanup();
});

const runnerResult = (gameId: string): RunnerResultMutationResult => ({
  gameId,
  performerId: 'p-2',
  status: 'finished',
  confirmed: true,
  finishSeconds: 60,
  raceClosed: false,
});

const renderSection = (
  sendMessage: ReturnType<typeof createMessageTransportMock>['send'],
  overrides?: {
    readonly currentGameId?: CurrentGameIdDTO | undefined;
    readonly timerDisplay?: TimerDisplayDTO | undefined;
    readonly gameCatalog?: GameCatalogDTO | undefined;
    readonly activeRun?: ActiveRunDTO | undefined;
    readonly strictMode?: boolean;
  },
): RenderResult => {
  if (sendMessage.getMockImplementation() === undefined) {
    sendMessage.mockResolvedValue(okTimer('g-7'));
  }
  const { transport, send } = createMessageTransportMock();
  send.mockImplementation(sendMessage);
  const o = overrides ?? {};
  const section = (
    <TimerControlSection
      sendMessage={transport}
      currentGameId={
        Object.hasOwn(o, 'currentGameId') ? o.currentGameId : baseCurrent
      }
      timerDisplay={Object.hasOwn(o, 'timerDisplay') ? o.timerDisplay : baseTimer}
      gameCatalog={Object.hasOwn(o, 'gameCatalog') ? o.gameCatalog : baseCatalog}
      activeRun={Object.hasOwn(o, 'activeRun') ? o.activeRun : baseActiveRun}
    />
  );
  return render(
    o.strictMode === true ? <StrictMode>{section}</StrictMode> : section,
  );
};

// 本 file は TimerControlSection を全体として組み上げたときに sub-component 間 + hook 配線で
// 初めて成立する契約 (master shortcut の単走時非表示・per-runner 5 操作の dispatch・currentGameId
// 等) を集約する。個別 sub-component の単独責務は隣接 file (MainTimerRow.test / RunnerRow.test 等)
// に分担する。
//
// 終端は走者ごとの完走・リタイア確定で表現するため、全員の強制停止は提供しない。

describe('TimerControlSection / タイトル解決の配線 (catalog → header)', () => {
  it('ゲームタイトルをカタログから引いて見出しに表示する', () => {
    renderSection(vi.fn<ReturnType<typeof createMessageTransportMock>['send']>());
    expect(screen.getByTestId('timer-game-title').textContent).toContain(
      'タイトル A',
    );
  });

  it('カタログ未取込のときはタイトル代替表記 (未取込) を出す', () => {
    renderSection(vi.fn(), { gameCatalog: undefined });
    expect(screen.getByTestId('timer-game-title').textContent).toContain(
      '未取込',
    );
  });

  it('「対象のゲーム」には内部 ID ではなく解決済みタイトルを表示する', () => {
    renderSection(vi.fn<ReturnType<typeof createMessageTransportMock>['send']>());
    const target = screen.getByTestId('timer-gameid-input');
    expect(target.textContent).toBe('タイトル A');
    expect(target.textContent).not.toContain('g-7');
  });
});

describe('TimerControlSection / master shortcut (並走時のみ) の Message 配線', () => {
  // ▶ 全員 ボタンは状態に応じて master:startAll を呼ぶ (notStarted→Run.start / paused→Run.resume
  // は UseCase 内 timerStatus 出し分けで吸収する)。
  it('▶ 全員 (master) は paused 中なら master:startAll を送る', async () => {
    const send = vi.fn().mockResolvedValue(okTimer('g-7'));
    renderSection(send, {
      timerDisplay: { ...baseTimer, status: 'paused' },
    });
    fireEvent.click(screen.getByTestId('timer-resume-all'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('master:startAll', { gameId: 'g-7' });
    });
  });

  it('▶ 全員 (master) は notStarted なら master:startAll を送る (初回起動)', async () => {
    const send = vi.fn().mockResolvedValue(okTimer('g-7'));
    renderSection(send, {
      timerDisplay: { ...baseTimer, status: 'notStarted', elapsedSeconds: 0 },
    });
    fireEvent.click(screen.getByTestId('timer-resume-all'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('master:startAll', { gameId: 'g-7' });
    });
  });

  it('全員 Reset は危険操作で confirm 承認後に master:resetAll を送る', () => {
    const send = vi.fn().mockResolvedValue(okTimer('g-7'));
    renderSection(send);
    const spy = vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    fireEvent.click(screen.getByTestId('timer-reset-all'));
    expect(send).toHaveBeenCalledWith('master:resetAll', {
      gameId: 'g-7',
    });
    spy.mockRestore();
  });
});

describe('TimerControlSection / 単走時 (走者 1 人) は master shortcut SubArea ごと非表示', () => {
  it('走者 2 人 (並走) のとき master shortcut の ▶ 全員 / ↺ 全員 が存在する', () => {
    renderSection(vi.fn<ReturnType<typeof createMessageTransportMock>['send']>());
    expect(screen.getByTestId('timer-resume-all')).toBeTruthy();
    expect(screen.getByTestId('timer-reset-all')).toBeTruthy();
  });

  it('走者 1 人 (単走) のとき master shortcut の 全員 button + 経過 derived 表示が DOM に出ない (SubArea ごと非表示)', () => {
    renderSection(vi.fn(), {
      currentGameId: { gameId: 'g-solo' },
      timerDisplay: { ...baseTimer, gameId: 'g-solo' },
      gameCatalog: soloCatalog,
      activeRun: soloActiveRun,
    });
    expect(screen.queryByTestId('timer-resume-all')).toBeNull();
    expect(screen.queryByTestId('timer-reset-all')).toBeNull();
    expect(screen.queryByTestId('timer-main-elapsed')).toBeNull();
  });
});

describe('TimerControlSection / currentGameId 解決', () => {
  it('走者を表示しコメンタリを走者行に含めない', () => {
    renderSection(vi.fn<ReturnType<typeof createMessageTransportMock>['send']>());
    expect(screen.getByTestId('timer-runner-p-1')).toBeTruthy();
    expect(screen.getByTestId('timer-runner-p-2')).toBeTruthy();
    expect(screen.queryByText('コメンタリ')).toBeNull();
  });

  it('対象ゲームは配信進行の currentGameId に固定される', async () => {
    const send = vi.fn().mockResolvedValue(okTimer('g-99'));
    // ▶ 全員 は走者 2 人以上の catalog game でのみ出るため、別ゲームも含む catalog を与える。
    renderSection(send, {
      timerDisplay: { ...baseTimer, status: 'paused' },
      gameCatalog: {
        games: [
          {
            id: 'g-7',
            title: 'タイトル A',
            estimateSeconds: 1800,
            defaultPrepSeconds: 300,
            performers: [
              { id: 'p-1', displayName: '走者A', role: 'runner' },
              { id: 'p-2', displayName: '走者B', role: 'runner' },
            ],
          },
          {
            id: 'g-99',
            title: 'タイトル B',
            estimateSeconds: 1800,
            defaultPrepSeconds: 300,
            performers: [
              { id: 'p-9a', displayName: '走者C', role: 'runner' },
              { id: 'p-9b', displayName: '走者D', role: 'runner' },
            ],
          },
        ],
      },
    });
    fireEvent.click(screen.getByTestId('timer-resume-all'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('master:startAll', { gameId: 'g-7' });
    });
  });

  it('currentGameId が無く入力欄も空のときは master shortcut SubArea ごと出ない (走者 view が空・送信先未決のため UI ノイズ削減)', () => {
    const send = vi.fn();
    renderSection(send, {
      currentGameId: { gameId: null },
      timerDisplay: undefined,
    });
    // gameId 未解決のため buildRunnerViews が空配列を返し、master shortcut の表示条件 (走者 2 人以上)
    // も per-runner row も成立しない。結果として送信経路は構造的に存在しない。
    expect(screen.queryByTestId('timer-resume-all')).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('TimerControlSection / per-runner 5 操作の Message 配線', () => {
  it('notStarted 走者の ▶ クリックで runner:start を送る (アンカー未生成時の初の起動経路)', async () => {
    const send = vi.fn();
    renderSection(send, {
      activeRun: {
        run: {
          gameId: 'g-7',
          correctionOffsetSeconds: 0,
          runnerStates: [
            { performerId: 'p-1', status: 'notStarted' as const, pausedAccumulationSeconds: 0 },
            { performerId: 'p-2', status: 'notStarted' as const, pausedAccumulationSeconds: 0 },
          ],
        },
      },
    });
    fireEvent.click(screen.getByTestId('timer-runner-play-p-1'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('runner:start', {
        gameId: 'g-7',
        performerId: 'p-1',
      });
    });
  });

  it('paused 走者の ▶ クリックで runner:pauseResume(action=resume) を送る', async () => {
    const send = vi.fn();
    renderSection(send, {
      activeRun: {
        run: {
          gameId: 'g-7',
          correctionOffsetSeconds: 0,
          anchor: { actualStartTime: '2026-06-20T13:00:00+09:00' },
          runnerStates: [
            { performerId: 'p-1', status: 'paused' as const, pausedAccumulationSeconds: 0, lastPausedAt: '2026-06-20T13:00:30+09:00' },
            { performerId: 'p-2', status: 'finished' as const, pausedAccumulationSeconds: 0, finishTimeSeconds: 1234 },
          ],
        },
      },
    });
    fireEvent.click(screen.getByTestId('timer-runner-play-p-1'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('runner:pauseResume', {
        gameId: 'g-7',
        performerId: 'p-1',
        action: 'resume',
      });
    });
  });

  it('running 走者の ⏸ クリックで runner:pauseResume(action=pause) を送る', async () => {
    const send = vi.fn();
    renderSection(send);
    fireEvent.click(screen.getByTestId('timer-runner-pause-p-1'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('runner:pauseResume', {
        gameId: 'g-7',
        performerId: 'p-1',
        action: 'pause',
      });
    });
  });

  it('未確定走者の完走確定は確認なしで runner:finish を一度だけ送る', () => {
    const send = vi.fn();
    renderSection(send);
    const spy = vi.spyOn(window, 'confirm');
    fireEvent.click(screen.getByTestId('timer-runner-finish-p-1'));
    expect(send).toHaveBeenCalledWith('runner:finish', {
      gameId: 'g-7',
      performerId: 'p-1',
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('未確定走者のインラインフォームから reason を渡して runner:forfeit を送る', () => {
    const send = vi.fn();
    renderSection(send);
    fireEvent.click(screen.getByTestId('timer-runner-forfeit-p-1'));
    fireEvent.change(screen.getByTestId('timer-runner-reason-p-1'), { target: { value: '体調不良' } });
    fireEvent.click(screen.getByText('リタイアを確定'));
    expect(send).toHaveBeenCalledWith('runner:forfeit', {
      gameId: 'g-7',
      performerId: 'p-1',
      reason: '体調不良',
    });
  });

  it('理由が空欄のままでも reason を空文字にして runner:forfeit を送る', () => {
    const send = vi.fn();
    renderSection(send);
    fireEvent.click(screen.getByTestId('timer-runner-forfeit-p-1'));
    fireEvent.click(screen.getByText('リタイアを確定'));
    expect(send).toHaveBeenCalledWith('runner:forfeit', {
      gameId: 'g-7',
      performerId: 'p-1',
      reason: '',
    });
  });

  it('確定済走者の行上の取消操作は runner:edit(action=revert) を送る', () => {
    const send = vi.fn();
    renderSection(send);
    const spy = vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    fireEvent.click(screen.getByTestId('timer-runner-revert-p-2'));
    expect(send).toHaveBeenCalledWith('runner:edit', {
      gameId: 'g-7',
      performerId: 'p-2',
      action: 'revert',
    });
    spy.mockRestore();
  });

  it('確定済走者の 編集 → タイム調整 入力 + 保存 は runner:edit(action=adjust, finishTimeSeconds=N) を送る', () => {
    const send = vi.fn();
    renderSection(send);
    fireEvent.click(screen.getByTestId('timer-runner-edit-p-2'));
    fireEvent.change(screen.getByTestId('timer-runner-edit-input-p-2'), {
      target: { value: '1:12:01' },
    });
    fireEvent.click(screen.getByTestId('timer-runner-edit-apply-p-2'));
    expect(send).toHaveBeenCalledWith('runner:edit', {
      gameId: 'g-7',
      performerId: 'p-2',
      action: 'adjust',
      finishTimeSeconds: 4321,
    });
  });

  it('catalog に居なくても完走確定済走者の行と 編集 button が描画される (catalog 外 revert 経路)', () => {
    const send = vi.fn();
    renderSection(send, {
      gameCatalog: {
        games: [
          {
            id: 'g-7',
            title: 'タイトル A',
            estimateSeconds: 1800,
            defaultPrepSeconds: 300,
            performers: [],
          },
        ],
      },
      activeRun: {
        run: {
          gameId: 'g-7',
          correctionOffsetSeconds: 0,
          runnerStates: [
            { performerId: 'p-ghost', status: 'finished' as const, pausedAccumulationSeconds: 0, finishTimeSeconds: 81 },
          ],
        },
      },
    });
    const row = screen.getByTestId('timer-runner-p-ghost');
    expect(row.textContent).toContain('未登録');
    expect(row.textContent).not.toContain('p-ghost');
    const spy = vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    fireEvent.click(screen.getByTestId('timer-runner-revert-p-ghost'));
    expect(send).toHaveBeenCalledWith('runner:edit', {
      gameId: 'g-7',
      performerId: 'p-ghost',
      action: 'revert',
    });
    spy.mockRestore();
  });

  it('カタログ未取込時は走者候補なしのメッセージが出る (catalog 走者 0 + finishes 0)', () => {
    renderSection(vi.fn(), {
      gameCatalog: undefined,
      activeRun: undefined,
    });
    expect(screen.getByTestId('timer-runners-empty')).toBeTruthy();
  });
});

describe('TimerControlSection / 強制停止の操作を表示しない', () => {
  // 誤った全員停止を避けるため、完走・リタイアは走者単位で確定する。
  it('全員の停止・一時停止・確定取消の操作(timer-stop / timer-pause / timer-reopen)は表示しない', () => {
    renderSection(vi.fn<ReturnType<typeof createMessageTransportMock>['send']>());
    expect(screen.queryByTestId('timer-stop')).toBeNull();
    expect(screen.queryByTestId('timer-pause')).toBeNull();
    expect(screen.queryByTestId('timer-reopen')).toBeNull();
  });

  it('「強制停止」ラベルを含むボタン / 文字列は section 内に存在しない', () => {
    renderSection(vi.fn<ReturnType<typeof createMessageTransportMock>['send']>());
    expect(screen.queryByText(/強制停止/)).toBeNull();
  });
});

describe('TimerControlSection / 操作履歴を表示しない', () => {
  // 過去の結果で操作画面を埋めないよう、履歴は NodeCG logger に委ねる。
  it('「直近の結果」見出しを持つ SubArea が section 内に存在しない', () => {
    renderSection(vi.fn<ReturnType<typeof createMessageTransportMock>['send']>());
    expect(screen.queryByText('直近の結果')).toBeNull();
  });

});

describe('TimerControlSection / 非同期操作の対象とフォーム保持', () => {
  it('3 つの gameId が不一致なら古い時計を隠し、操作を送らない', () => {
    const send = vi.fn();
    renderSection(send, {
      activeRun: {
        run: {
          gameId: 'g-active',
          correctionOffsetSeconds: 0,
          runnerStates: [],
        },
      },
      timerDisplay: { ...baseTimer, gameId: 'g-timer' },
    });

    expect(screen.getByTestId('timer-master-elapsed').textContent).toBe('--:--');
    expect(screen.getByRole('status').textContent).toContain('読み込み中');
    expect(screen.queryByTestId('timer-runner-play-p-1')).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('同一走者のゲーム切替では開いた修正フォームと入力値を引き継がない', () => {
    const send = vi.fn();
    const rendered = renderSection(send);
    fireEvent.click(screen.getByTestId('timer-runner-edit-p-2'));
    fireEvent.change(screen.getByTestId('timer-runner-edit-input-p-2'), {
      target: { value: '0:02:00' },
    });

    rendered.rerender(
      <TimerControlSection
        sendMessage={send}
        currentGameId={{ gameId: 'g-8' }}
        timerDisplay={{ ...baseTimer, gameId: 'g-8' }}
        gameCatalog={{
          games: [{
            id: 'g-8',
            title: 'タイトル B',
            estimateSeconds: 1800,
            defaultPrepSeconds: 300,
            performers: [{ id: 'p-2', displayName: '走者B', role: 'runner' }],
          }],
        }}
        activeRun={{
          run: {
            gameId: 'g-8',
            correctionOffsetSeconds: 0,
            runnerStates: [{
              performerId: 'p-2',
              status: 'finished',
              pausedAccumulationSeconds: 0,
              finishTimeSeconds: 75,
            }],
          },
        }}
      />,
    );

    expect(screen.queryByTestId('timer-runner-edit-panel-p-2')).toBeNull();
    fireEvent.click(screen.getByTestId('timer-runner-edit-p-2'));
    expect(
      screen.getByTestId('timer-runner-edit-input-p-2').getAttribute('value'),
    ).toBe('0:01:15');
  });

  it('対象名と操作名を含む失敗結果を表示する', async () => {
    const send = vi.fn().mockResolvedValue(
      err(appError('EXTERNAL', '接続失敗')),
    );
    renderSection(send);
    fireEvent.click(screen.getByTestId('timer-runner-finish-p-1'));

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('失敗');
    });
    expect(screen.getByRole('status').textContent).toContain('タイトル A・走者A');
    expect(screen.getByRole('status').textContent).toContain('完走を確定');
  });

  it('master 開始の ack 待ち中は reset と走者操作を送らない', () => {
    const pending = new Promise<never>(() => undefined);
    const send = vi.fn().mockReturnValue(pending);
    renderSection(send, { timerDisplay: { ...baseTimer, status: 'paused' } });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);

    fireEvent.click(screen.getByTestId('timer-resume-all'));
    fireEvent.click(screen.getByTestId('timer-reset-all'));
    fireEvent.click(screen.getByTestId('timer-runner-finish-p-1'));

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('master:startAll', { gameId: 'g-7' });
    confirm.mockRestore();
  });

  it.each([
    { input: '0:01:00', staysOpen: false, seconds: 60 },
    { input: '0:01:01', staysOpen: true, seconds: 61 },
    { input: '00:01:00', staysOpen: true, seconds: 60 },
  ])('保存中に入力を $input にすると成功後の編集継続は $staysOpen になる', async ({ input, staysOpen, seconds }) => {
    const saved = Promise.withResolvers<Result<RunnerResultMutationResult, AppError>>();
    const send = vi.fn().mockReturnValueOnce(saved.promise).mockResolvedValue(ok(runnerResult('g-7')));
    renderSection(send);
    fireEvent.click(screen.getByTestId('timer-runner-edit-p-2'));
    fireEvent.change(screen.getByTestId('timer-runner-edit-input-p-2'), {
      target: { value: '0:01:00' },
    });
    fireEvent.click(screen.getByTestId('timer-runner-edit-apply-p-2'));
    expect(send).toHaveBeenCalledWith('runner:edit', {
      gameId: 'g-7', performerId: 'p-2', action: 'adjust', finishTimeSeconds: 60,
    });
    expect(screen.getByTestId('timer-runner-edit-input-p-2').hasAttribute('disabled')).toBe(false);
    fireEvent.change(screen.getByTestId('timer-runner-edit-input-p-2'), { target: { value: input } });
    await act(async () => { saved.resolve(ok(runnerResult('g-7'))); await saved.promise; });
    expect(screen.getByRole('status').textContent).toBe('タイトル A・走者B — タイムを修正: 完了');
    if (!staysOpen) {
      expect(screen.queryByTestId('timer-runner-edit-panel-p-2')).toBeNull();
      return;
    }
    expect(screen.getByTestId('timer-runner-edit-panel-p-2')).toBeTruthy();
    expect(screen.getByTestId('timer-runner-edit-input-p-2').getAttribute('value')).toBe(input);
    expect(screen.getByTestId('timer-runner-edit-apply-p-2').hasAttribute('disabled')).toBe(false);
    fireEvent.click(screen.getByTestId('timer-runner-edit-apply-p-2'));
    expect(send).toHaveBeenLastCalledWith('runner:edit', {
      gameId: 'g-7', performerId: 'p-2', action: 'adjust', finishTimeSeconds: seconds,
    });
    await waitFor(() => { expect(screen.queryByTestId('timer-runner-edit-panel-p-2')).toBeNull(); });
  });

  it('一度成功した後の二度目のタイム修正が失敗してもフォームと入力値を保つ', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(ok(runnerResult('g-7')))
      .mockResolvedValueOnce(err(appError('EXTERNAL', '保存失敗')));
    renderSection(send);
    fireEvent.click(screen.getByTestId('timer-runner-edit-p-2'));
    fireEvent.change(screen.getByTestId('timer-runner-edit-input-p-2'), {
      target: { value: '0:02:00' },
    });
    fireEvent.click(screen.getByTestId('timer-runner-edit-apply-p-2'));
    await waitFor(() => {
      expect(screen.queryByTestId('timer-runner-edit-panel-p-2')).toBeNull();
    });

    fireEvent.click(screen.getByTestId('timer-runner-edit-p-2'));
    fireEvent.change(screen.getByTestId('timer-runner-edit-input-p-2'), {
      target: { value: '0:03:00' },
    });
    fireEvent.click(screen.getByTestId('timer-runner-edit-apply-p-2'));

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('タイムを修正: 失敗');
    });
    expect(screen.getByTestId('timer-runner-edit-panel-p-2')).toBeTruthy();
    expect(
      screen.getByTestId('timer-runner-edit-input-p-2').getAttribute('value'),
    ).toBe('0:03:00');
  });

  it('リタイア成功時はフォームを閉じて理由を消去し、失敗時はフォームと理由を保つ', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(ok(runnerResult('g-7')))
      .mockResolvedValueOnce(err(appError('EXTERNAL', '保存失敗')));
    renderSection(send);

    fireEvent.click(screen.getByTestId('timer-runner-forfeit-p-1'));
    fireEvent.change(screen.getByTestId('timer-runner-reason-p-1'), {
      target: { value: '体調不良' },
    });
    fireEvent.click(screen.getByText('リタイアを確定'));
    await waitFor(() => {
      expect(screen.queryByTestId('timer-runner-forfeit-form-p-1')).toBeNull();
    });

    fireEvent.click(screen.getByTestId('timer-runner-forfeit-p-1'));
    expect(
      screen.getByTestId('timer-runner-reason-p-1').getAttribute('value'),
    ).toBe('');
    fireEvent.change(screen.getByTestId('timer-runner-reason-p-1'), {
      target: { value: '機材トラブル' },
    });
    fireEvent.click(screen.getByText('リタイアを確定'));
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('リタイア: 失敗');
    });
    expect(screen.getByTestId('timer-runner-forfeit-form-p-1')).toBeTruthy();
    expect(
      screen.getByTestId('timer-runner-reason-p-1').getAttribute('value'),
    ).toBe('機材トラブル');
  });

  it('revert 成功時だけ編集フォームを閉じ、再完走後に開くと最新タイムで初期化する', async () => {
    const send = vi.fn().mockResolvedValue(ok(runnerResult('g-7')));
    const rendered = renderSection(send);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByTestId('timer-runner-edit-p-2'));
    fireEvent.change(screen.getByTestId('timer-runner-edit-input-p-2'), {
      target: { value: '0:20:00' },
    });
    fireEvent.click(screen.getByTestId('timer-runner-revert-p-2'));
    await waitFor(() => {
      expect(screen.queryByTestId('timer-runner-edit-panel-p-2')).toBeNull();
    });

    rendered.rerender(
      <TimerControlSection
        sendMessage={send}
        currentGameId={{ gameId: 'g-7' }}
        timerDisplay={baseTimer}
        gameCatalog={baseCatalog}
        activeRun={{
          run: {
            gameId: 'g-7',
            correctionOffsetSeconds: 0,
            runnerStates: [
              { performerId: 'p-1', status: 'running', pausedAccumulationSeconds: 0 },
              { performerId: 'p-2', status: 'running', pausedAccumulationSeconds: 0 },
            ],
          },
        }}
      />,
    );
    rendered.rerender(
      <TimerControlSection
        sendMessage={send}
        currentGameId={{ gameId: 'g-7' }}
        timerDisplay={baseTimer}
        gameCatalog={baseCatalog}
        activeRun={{
          run: {
            gameId: 'g-7',
            correctionOffsetSeconds: 0,
            runnerStates: [
              { performerId: 'p-1', status: 'running', pausedAccumulationSeconds: 0 },
              { performerId: 'p-2', status: 'finished', pausedAccumulationSeconds: 0, finishTimeSeconds: 75 },
            ],
          },
        }}
      />,
    );

    expect(screen.queryByTestId('timer-runner-edit-panel-p-2')).toBeNull();
    fireEvent.click(screen.getByTestId('timer-runner-edit-p-2'));
    expect(
      screen.getByTestId('timer-runner-edit-input-p-2').getAttribute('value'),
    ).toBe('0:01:15');
    confirm.mockRestore();
  });

  it('revert 失敗時は開いていた編集フォームと入力値を保つ', async () => {
    const send = vi.fn().mockResolvedValue(err(appError('EXTERNAL', '取消失敗')));
    renderSection(send);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByTestId('timer-runner-edit-p-2'));
    fireEvent.change(screen.getByTestId('timer-runner-edit-input-p-2'), {
      target: { value: '0:20:00' },
    });
    fireEvent.click(screen.getByTestId('timer-runner-revert-p-2'));

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('確定を取り消して計測を再開: 失敗');
    });
    expect(screen.getByTestId('timer-runner-edit-panel-p-2')).toBeTruthy();
    expect(
      screen.getByTestId('timer-runner-edit-input-p-2').getAttribute('value'),
    ).toBe('0:20:00');
    confirm.mockRestore();
  });

  it('操作中と完了の通知は送信時の対象を示し、次の操作後は最新1件だけを表示する', async () => {
    const pending = new Promise<never>(() => undefined);
    const pendingSend = vi.fn().mockReturnValue(pending);
    renderSection(pendingSend);
    fireEvent.click(screen.getByTestId('timer-runner-finish-p-1'));
    expect(screen.getByRole('status').textContent).toBe(
      'タイトル A・走者A — 完走を確定: 処理中',
    );
    cleanup();

    const successSend = vi.fn().mockResolvedValue(ok(runnerResult('g-7')));
    renderSection(successSend);
    fireEvent.click(screen.getByTestId('timer-runner-finish-p-1'));
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toBe(
        'タイトル A・走者A — 完走を確定: 完了',
      );
    });
    using confirm = vi.spyOn(window, 'confirm');
    confirm.mockReturnValue(true);
    successSend.mockResolvedValueOnce(okTimer('g-7'));
    fireEvent.click(screen.getByTestId('timer-reset-all'));
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toBe('タイトル A — 全員リセット: 完了');
    });
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.queryByText('タイトル A・走者A — 完走を確定: 完了')).toBeNull();
    expect(screen.queryByText('直近の結果')).toBeNull();
    expect(screen.queryByText('一斉 Start / 再開')).toBeNull();
    expect(screen.queryByText('全走者リセット')).toBeNull();
    expect(screen.queryByText('走者を完走確定した')).toBeNull();
    expect(screen.queryByText('走者をリタイア確定した')).toBeNull();
    expect(screen.queryByText('走者の結果を編集した')).toBeNull();
  });

  it('ゲーム切替後は切替前の通知と編集中の入力を残さない', async () => {
    const send = vi.fn().mockResolvedValue(ok(runnerResult('g-7')));
    const rendered = renderSection(send);
    fireEvent.click(screen.getByTestId('timer-runner-finish-p-1'));
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('タイトル A・走者A');
    });
    fireEvent.click(screen.getByTestId('timer-runner-edit-p-2'));
    fireEvent.change(screen.getByTestId('timer-runner-edit-input-p-2'), { target: { value: '0:01:01' } });

    rendered.rerender(
      <TimerControlSection
        sendMessage={send}
        currentGameId={{ gameId: 'g-solo' }}
        timerDisplay={{ ...baseTimer, gameId: 'g-solo' }}
        gameCatalog={soloCatalog}
        activeRun={soloActiveRun}
      />,
    );
    expect(screen.queryByText(/タイトル A・走者A/)).toBeNull();
    expect(screen.queryByTestId('timer-runner-edit-panel-p-2')).toBeNull();
    rendered.rerender(
      <TimerControlSection
        sendMessage={send}
        currentGameId={baseCurrent}
        timerDisplay={baseTimer}
        gameCatalog={baseCatalog}
        activeRun={baseActiveRun}
      />,
    );
    expect(screen.queryByTestId('timer-runner-edit-panel-p-2')).toBeNull();
    fireEvent.click(screen.getByTestId('timer-runner-edit-p-2'));
    expect(screen.getByTestId('timer-runner-edit-input-p-2').getAttribute('value')).toBe('0:20:34');
  });

  it('runner 操作直後の同一 tick に master 操作を重ねても一件だけ送る', () => {
    const pending = new Promise<never>(() => undefined);
    const send = vi.fn().mockReturnValue(pending);
    renderSection(send, {
      timerDisplay: { ...baseTimer, status: 'paused' },
      activeRun: {
        run: {
          gameId: 'g-7',
          correctionOffsetSeconds: 0,
          runnerStates: [
            { performerId: 'p-1', status: 'paused', pausedAccumulationSeconds: 0 },
            { performerId: 'p-2', status: 'finished', pausedAccumulationSeconds: 0, finishTimeSeconds: 1234 },
          ],
        },
      },
    });
    const runnerPlay = screen.getByTestId('timer-runner-play-p-1');
    const masterPlay = screen.getByTestId('timer-resume-all');
    act(() => {
      runnerPlay.click();
      expect(masterPlay.hasAttribute('disabled')).toBe(false);
      masterPlay.click();
    });

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('runner:pauseResume', {
      gameId: 'g-7',
      performerId: 'p-1',
      action: 'resume',
    });
  });

  it('reset 直後の同一 tick に start を重ねても reset だけ送る', () => {
    const pending = new Promise<never>(() => undefined);
    const send = vi.fn().mockReturnValue(pending);
    renderSection(send, { timerDisplay: { ...baseTimer, status: 'paused' } });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const reset = screen.getByTestId('timer-reset-all');
    const start = screen.getByTestId('timer-resume-all');
    act(() => {
      reset.click();
      expect(start.hasAttribute('disabled')).toBe(false);
      start.click();
    });

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('master:resetAll', { gameId: 'g-7' });
    confirm.mockRestore();
  });

  it('送信が reject しても失敗を表示し、その後の操作を送れる', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('接続が切断されました'))
      .mockResolvedValueOnce(ok(runnerResult('g-7')));
    renderSection(send);

    fireEvent.click(screen.getByTestId('timer-runner-finish-p-1'));
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('完走を確定: 失敗');
    });

    fireEvent.click(screen.getByTestId('timer-runner-pause-p-1'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledTimes(2);
    });
    expect(send).toHaveBeenLastCalledWith('runner:pauseResume', {
      gameId: 'g-7',
      performerId: 'p-1',
      action: 'pause',
    });
  });

  it('React StrictMode でも一度の操作につき一度だけ送信する', async () => {
    const send = vi.fn().mockResolvedValue(ok(runnerResult('g-7')));
    renderSection(send, { strictMode: true });

    fireEvent.click(screen.getByTestId('timer-runner-finish-p-1'));

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('完走を確定: 完了');
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('ack 待ち中に sendMessage が変わっても同じコマンドを再送しない', async () => {
    const acknowledgement = ok(runnerResult('g-7'));
    const pending = Promise.withResolvers<typeof acknowledgement>();
    const firstSend = vi.fn().mockReturnValue(pending.promise);
    const rendered = renderSection(firstSend);
    fireEvent.click(screen.getByTestId('timer-runner-finish-p-1'));

    const replacementSend = vi.fn().mockResolvedValue(acknowledgement);
    rendered.rerender(
      <TimerControlSection
        sendMessage={replacementSend}
        currentGameId={baseCurrent}
        timerDisplay={baseTimer}
        gameCatalog={baseCatalog}
        activeRun={baseActiveRun}
      />,
    );

    expect(firstSend).toHaveBeenCalledTimes(1);
    expect(replacementSend).not.toHaveBeenCalled();
    pending.resolve(acknowledgement);
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('完走を確定: 完了');
    });
    expect(firstSend).toHaveBeenCalledTimes(1);
    expect(replacementSend).not.toHaveBeenCalled();
  });
});
