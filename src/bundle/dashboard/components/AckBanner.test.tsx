import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
});

import { AckBanner } from '@/bundle/dashboard/components/AckBanner';
import {
  appError,
  appErrorWithHint,
  getUserMessage,
} from '@/domain/shared/app-error';
import { err, ok } from '@/domain/shared/result';

describe('AckBanner', () => {
  it('idle 時は何も描画しない', () => {
    const { container } = render(<AckBanner state={{ kind: 'idle' }} />);
    expect(container.firstChild).toBeNull();
  });

  it('pending 時は「処理中…」と Spinner を描画する', () => {
    render(<AckBanner state={{ kind: 'pending' }} />);
    const banner = screen.getByTestId('ack-banner-pending');
    expect(banner.textContent).toContain('処理中…');
    expect(banner.getAttribute('aria-busy')).toBe('true');
  });

  it('settled 成功時は renderSuccess の文言を描画する', () => {
    render(
      <AckBanner
        state={{ kind: 'settled', result: ok({ applied: true }) }}
        renderSuccess={(data) => `applied=${String(data.applied)}`}
      />,
    );
    expect(screen.getByTestId('ack-banner-success').textContent).toContain(
      'applied=true',
    );
  });

  describe('settled 失敗時の表示', () => {
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('オペレーター向け user message を表示し、内部 code/message は画面に出さない', () => {
      render(
        <AckBanner
          state={{
            kind: 'settled',
            result: err(
              appError(
                'INVARIANT',
                'entries が存在するのに current が 0 件です',
              ),
            ),
          }}
        />,
      );
      const banner = screen.getByTestId('ack-banner-error');
      const text = banner.textContent;
      expect(text).toContain(getUserMessage(appError('INVARIANT', '')));
      // 内部用語(code 表記 / 元 message)が画面に出ないこと。
      expect(text).not.toContain('[INVARIANT]');
      expect(text).not.toContain('entries が存在するのに');
      expect(text).not.toContain('current が 0 件');
    });

    it.each(
      [
        'VALIDATION',
        'NOT_FOUND',
        'CONFLICT',
        'EXTERNAL',
        'INTERNAL',
        'NOT_IMPLEMENTED',
        'INVARIANT',
      ] as const,
    )('code=%s でも内部 code 表記 [CODE] を画面に含めない', (code) => {
      render(
        <AckBanner
          state={{
            kind: 'settled',
            result: err(appError(code, '内部メッセージ詳細')),
          }}
        />,
      );
      const text = screen.getByTestId('ack-banner-error').textContent;
      expect(text).not.toContain(`[${code}]`);
      expect(text).not.toContain('内部メッセージ詳細');
      expect(text).toContain(getUserMessage(appError(code, '')));
    });

    it('userHint 付き AppError は汎用文言ではなく具体的な対処文言を表示する', () => {
      render(
        <AckBanner
          state={{
            kind: 'settled',
            result: err(
              appErrorWithHint(
                'CONFLICT',
                '現在のゲームが計測中のため前進できません(停止/リセットしてください)',
                '走者が計測中のため進行を変更できません。該当走者の完走またはリタイアを確定するか、タイマーをリセットしてから操作してください。',
              ),
            ),
          }}
        />,
      );
      const text = screen.getByTestId('ack-banner-error').textContent;
      expect(text).toContain(
        '走者が計測中のため進行を変更できません。該当走者の完走またはリタイアを確定するか、タイマーをリセットしてから操作してください。',
      );
      expect(text).not.toContain('現在の状態と操作が競合しています');
    });

    it('内部 detail を console.error に出力する(開発者向け log 経路)', () => {
      const cause = new Error('root');
      render(
        <AckBanner
          state={{
            kind: 'settled',
            result: err(appError('EXTERNAL', 'Sheets API 4xx', cause)),
          }}
        />,
      );
      expect(console.error).toHaveBeenCalledWith(
        expect.stringContaining('[EXTERNAL] Sheets API 4xx'),
        cause,
      );
    });
  });
});
