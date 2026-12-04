import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MasterShortcutFlags } from '@/bundle/dashboard/hooks/use-timer-controls';
import { MainTimerRow } from '@/bundle/dashboard/sections/timer-control/MainTimerRow';

afterEach(() => {
  cleanup();
});

const allowAll: MasterShortcutFlags = {
  canStartAll: true,
  canResetAll: true,
};

const renderRow = (overrides?: {
  readonly elapsedSeconds?: number | undefined;
  readonly flags?: MasterShortcutFlags;
  readonly noTarget?: boolean;
  readonly startInFlight?: boolean;
  readonly resetInFlight?: boolean;
}): void => {
  render(
    <MainTimerRow
      elapsedSeconds={overrides?.elapsedSeconds ?? 125}
      onResumeAll={vi.fn()}
      onResetAll={vi.fn()}
      startInFlight={overrides?.startInFlight ?? false}
      resetInFlight={overrides?.resetInFlight ?? false}
      noTarget={overrides?.noTarget ?? false}
      flags={overrides?.flags ?? allowAll}
    />,
  );
};

describe('MainTimerRow / 経過 derived 表示と master shortcut 2 ボタン', () => {
  it('elapsedSeconds=125 を mm:ss (02:05) で表示する (derived value をそのまま流す)', () => {
    renderRow();
    expect(screen.getByTestId('timer-main-elapsed').textContent).toBe('02:05');
  });

  it('全員 Resume / 全員 Reset の testId を常に提供する (master shortcut 基本セット)', () => {
    renderRow();
    expect(screen.getByTestId('timer-resume-all')).toBeTruthy();
    expect(screen.getByTestId('timer-reset-all')).toBeTruthy();
  });

  it('全員 Resume / 全員 Reset は aria-label に「全員」を含む (master shortcut の意図を A11y で担保)', () => {
    renderRow();
    expect(
      screen.getByTestId('timer-resume-all').getAttribute('aria-label'),
    ).toContain('全員');
    expect(
      screen.getByTestId('timer-reset-all').getAttribute('aria-label'),
    ).toContain('全員');
  });
});

describe('MainTimerRow / 全員 Reset の確認文言は新語彙 (未開始) を使う', () => {
  it('確認文言に「未開始」を含み「未起動」を含まない (走者状態語彙の統一)', () => {
    renderRow();
    const spy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    fireEvent.click(screen.getByTestId('timer-reset-all'));
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('未開始'));
    expect(spy).not.toHaveBeenCalledWith(expect.stringContaining('未起動'));
    spy.mockRestore();
  });
});

describe('MainTimerRow / noTarget + flags で button が disabled', () => {
  it('noTarget=true のとき 全員 Resume / 全員 Reset が disabled になる', () => {
    renderRow({ noTarget: true });
    expect(
      screen.getByTestId('timer-resume-all').getAttribute('disabled'),
    ).not.toBeNull();
    expect(
      screen.getByTestId('timer-reset-all').getAttribute('disabled'),
    ).not.toBeNull();
  });

  it('canStartAll=false のとき 全員 Resume が disabled になる (running などで二重起動を禁ずる)', () => {
    renderRow({ flags: { canStartAll: false, canResetAll: true } });
    expect(
      screen.getByTestId('timer-resume-all').getAttribute('disabled'),
    ).not.toBeNull();
  });

  it('canResetAll=false のとき 全員 Reset が disabled になる (notStarted は動いていない時計のリセット不要)', () => {
    renderRow({ flags: { canStartAll: true, canResetAll: false } });
    expect(
      screen.getByTestId('timer-reset-all').getAttribute('disabled'),
    ).not.toBeNull();
  });
});

describe('MainTimerRow / inFlight 中は disabled + 「処理中…」表示 (ちらつき防止)', () => {
  // 仕様: ack 受信 → inFlight=false の瞬間に「derived 値の 1s tick 反映待ち」で button が
  // 一時 enabled に戻る経路を絶つため、disabled prop は inFlight を最上位で見る。
  // canStartAll/canResetAll が true(=操作可能を示唆)であっても、inFlight 中は disabled を強制する。
  it('startInFlight=true のとき 全員 Resume が disabled になり「処理中…」を表示する (canStartAll=true でも強制 disabled)', () => {
    renderRow({ startInFlight: true, flags: { canStartAll: true, canResetAll: true } });
    const btn = screen.getByTestId('timer-resume-all');
    expect(btn.getAttribute('disabled')).not.toBeNull();
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.textContent).toContain('処理中');
  });

  it('resetInFlight=true のとき 全員 Reset が disabled になり「処理中…」を表示する (canResetAll=true でも強制 disabled)', () => {
    renderRow({ resetInFlight: true, flags: { canStartAll: true, canResetAll: true } });
    const btn = screen.getByTestId('timer-reset-all');
    expect(btn.getAttribute('disabled')).not.toBeNull();
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.textContent).toContain('処理中');
  });
});
