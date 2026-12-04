import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
});

import { QrCodesSection } from '@/bundle/dashboard/sections/qr-codes';
import { ok } from '@/domain/shared/result';

describe('QrCodesSection', () => {
  it('左右 URL を入力して反映ボタンで qrCodes:set を送る(両 URL 同送・左=X / 右=Horaro)', async () => {
    // 配信運用で定めた左右順序: 左 input = ファルコム RTA の X URL、
    // 右 input = Horaro / 進行スケジュールスプレッドシート URL。
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <QrCodesSection
        sendMessage={send}
        qrCodes={{ left: '', right: '' }}
      />,
    );
    fireEvent.change(screen.getByTestId('qr-codes-left'), {
      target: { value: 'https://x.com/example_event' },
    });
    fireEvent.change(screen.getByTestId('qr-codes-right'), {
      target: { value: 'https://horaro.org/example-event' },
    });
    fireEvent.click(screen.getByTestId('qr-codes-submit'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('qrCodes:set', {
        left: 'https://x.com/example_event',
        right: 'https://horaro.org/example-event',
      });
    });
  });

  it('既存 Replicant 値で input が初期化される(空文字も含む)', () => {
    render(
      <QrCodesSection
        sendMessage={vi.fn()}
        qrCodes={{ left: 'https://example.com/left', right: '' }}
      />,
    );
    expect(screen.getByTestId('section-qr-codes').textContent)
      .toContain('waiting レイアウト右側に30秒交互で表示するQR。空欄は表示しない');
    // input の初期値は getAttribute('value') で取得する(HTMLElement に value プロパティを要求しない)。
    expect(
      screen.getByTestId('qr-codes-left').getAttribute('value'),
    ).toBe('https://example.com/left');
    expect(
      screen.getByTestId('qr-codes-right').getAttribute('value'),
    ).toBe('');
  });

  it('qrCodes 未取得時は両 input が空文字で初期化される', () => {
    render(<QrCodesSection sendMessage={vi.fn()} qrCodes={undefined} />);
    expect(
      screen.getByTestId('qr-codes-left').getAttribute('value'),
    ).toBe('');
    expect(
      screen.getByTestId('qr-codes-right').getAttribute('value'),
    ).toBe('');
  });

  it('mount 後に Replicant が hydrate されたら input へ反映する', () => {
    const { rerender } = render(
      <QrCodesSection sendMessage={vi.fn()} qrCodes={undefined} />,
    );
    expect(
      screen.getByTestId('qr-codes-left').getAttribute('value'),
    ).toBe('');

    rerender(
      <QrCodesSection
        sendMessage={vi.fn()}
        qrCodes={{ left: 'https://x.com/example_event', right: 'https://horaro.org/example-event' }}
      />,
    );
    expect(
      screen.getByTestId('qr-codes-left').getAttribute('value'),
    ).toBe('https://x.com/example_event');
    expect(
      screen.getByTestId('qr-codes-right').getAttribute('value'),
    ).toBe('https://horaro.org/example-event');
  });

  it('空文字のまま送信できる(QR を消す運用)', async () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <QrCodesSection
        sendMessage={send}
        qrCodes={{ left: 'old', right: 'old' }}
      />,
    );
    fireEvent.change(screen.getByTestId('qr-codes-left'), {
      target: { value: '' },
    });
    fireEvent.change(screen.getByTestId('qr-codes-right'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByTestId('qr-codes-submit'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('qrCodes:set', { left: '', right: '' });
    });
  });
});
