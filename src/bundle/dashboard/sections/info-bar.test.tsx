import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
});

import { InfoBarSection } from '@/bundle/dashboard/sections/info-bar';
import type { InfoBarSettingsDTO } from '@/domain/infobar/info-bar-settings';
import { ok } from '@/domain/shared/result';

describe('InfoBarSection', () => {
  it('parallel + items のみで infobar:set を送る(rotationIntervalSeconds は含めない)', async () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    const settings: InfoBarSettingsDTO = {
      items: ['Twitter: @example'],
      displayMode: 'parallel',
    };
    render(<InfoBarSection sendMessage={send} infoBarSettings={settings} />);
    fireEvent.change(screen.getByTestId('info-bar-items'), {
      target: { value: 'foo\n\nbar' },
    });
    fireEvent.click(screen.getByTestId('info-bar-submit'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('infobar:set', {
        mode: 'parallel',
        items: ['foo', 'bar'],
      });
    });
  });

  it('mount 後に届いた Replicant 値がフォームへ反映され、そのまま送信できる', async () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    const { rerender } = render(
      <InfoBarSection sendMessage={send} infoBarSettings={undefined} />,
    );
    rerender(
      <InfoBarSection
        sendMessage={send}
        infoBarSettings={{
          items: ['一行目', '二行目'],
          displayMode: 'rotation',
          rotationIntervalSeconds: 12,
        }}
      />,
    );
    fireEvent.click(screen.getByTestId('info-bar-submit'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('infobar:set', {
        mode: 'rotation',
        items: ['一行目', '二行目'],
        rotationIntervalSeconds: 12,
      });
    });
  });

  it('rotation 切替時は rotationIntervalSeconds が payload に入る', async () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <InfoBarSection
        sendMessage={send}
        infoBarSettings={undefined}
      />,
    );
    fireEvent.click(screen.getByTestId('info-bar-mode-rotation'));
    fireEvent.change(screen.getByTestId('info-bar-items'), {
      target: { value: 'a\nb' },
    });
    fireEvent.change(screen.getByTestId('info-bar-interval'), {
      target: { value: '8' },
    });
    fireEvent.click(screen.getByTestId('info-bar-submit'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('infobar:set', {
        mode: 'rotation',
        items: ['a', 'b'],
        rotationIntervalSeconds: 8,
      });
    });
  });
});
