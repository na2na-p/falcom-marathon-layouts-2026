import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { GameTitleHeader } from '@/bundle/dashboard/sections/timer-control/GameTitleHeader';

afterEach(() => {
  cleanup();
});

describe('GameTitleHeader', () => {
  it('title prop で渡された文字列を h3 (timer-game-title) に表示する', () => {
    render(
      <GameTitleHeader title="タイトル A" status="running" elapsedSeconds={0} />,
    );
    expect(screen.getByTestId('timer-game-title').textContent).toBe('タイトル A');
  });

  it('status からタイマー状態 Badge ラベルが導出される (running)', () => {
    const { container } = render(
      <GameTitleHeader title="タイトル A" status="running" elapsedSeconds={0} />,
    );
    // Badge は h3 と同じ親 div 内に並ぶ。ラベル文字列を含むことを担保する。
    expect(container.textContent).toContain('計測中');
  });

  it('status=finished のとき Badge ラベルは「完走」へ切り替わる(「停止」を出さない)', () => {
    const { container } = render(
      <GameTitleHeader title="タイトル A" status="finished" elapsedSeconds={0} />,
    );
    expect(container.textContent).toContain('完走');
    expect(container.textContent).not.toContain('停止');
  });

  it('master timer 数字を timer-master-elapsed として表示する (1 時間未満は mm:ss・計測中の秒単位更新前提)', () => {
    // derived max(per-runner timer) を TimerDisplayDTO.elapsedSeconds 経由でそのまま受け取る。
    // 11 秒 = 0:11 (formatElapsed・1 時間未満は h を省略する)。
    render(
      <GameTitleHeader title="タイトル A" status="running" elapsedSeconds={11} />,
    );
    expect(screen.getByTestId('timer-master-elapsed').textContent).toBe('00:11');
  });

  it('未配信時は状態に不明、経過時間に --:-- を表示する', () => {
    render(
      <GameTitleHeader title="(未設定)" status={undefined} elapsedSeconds={undefined} />,
    );
    expect(screen.getByText('不明').textContent).toBe('不明');
    expect(screen.getByTestId('timer-master-elapsed').textContent).toBe('--:--');
  });

  it('1 時間超では h:mm:ss 形式で master timer 数字を表示する', () => {
    // 3661 秒 = 1:01:01 (formatElapsed・hours 1 以上で h を表示)。
    render(
      <GameTitleHeader title="タイトル A" status="running" elapsedSeconds={3661} />,
    );
    expect(screen.getByTestId('timer-master-elapsed').textContent).toBe('1:01:01');
  });

  it('noTarget=true のとき master timer 数字を未配信扱いに倒して旧値残存を防ぐ (current 切替直後の整合性違反防止)', () => {
    // 仕様: 「(対象ゲーム未設定)」と併記したまま timerDisplay Replicant の旧 elapsedSeconds が
    // 一瞬残る経路を絶つ。elapsedSeconds が値を持っていても noTarget=true なら数字を出さず、
    // 既存の '--:--' placeholder に倒す(数字非表示 = 未配信扱い)。
    render(
      <GameTitleHeader
        title="(対象ゲーム未設定)"
        status="running"
        elapsedSeconds={124}
        noTarget={true}
      />,
    );
    expect(screen.getByTestId('timer-master-elapsed').textContent).toBe('--:--');
  });

  it('noTarget=false (規定動作・対象ゲーム設定済) では elapsedSeconds をそのまま流す', () => {
    render(
      <GameTitleHeader
        title="タイトル A"
        status="running"
        elapsedSeconds={11}
        noTarget={false}
      />,
    );
    expect(screen.getByTestId('timer-master-elapsed').textContent).toBe('00:11');
  });
});
