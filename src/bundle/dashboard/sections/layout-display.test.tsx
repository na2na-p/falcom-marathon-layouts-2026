import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
});

import { LayoutDisplaySection } from '@/bundle/dashboard/sections/layout-display';
import { ok } from '@/domain/shared/result';

describe('LayoutDisplaySection', () => {
  it('チェック ON でその場で layoutDisplay:set { showDate: true } を送る', async () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <LayoutDisplaySection
        sendMessage={send}
        layoutDisplaySettings={{ showDate: false }}
      />,
    );
    fireEvent.click(screen.getByTestId('layout-display-show-date'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('layoutDisplay:set', {
        showDate: true,
      });
    });
  });

  it('チェック OFF でその場で layoutDisplay:set { showDate: false } を送る', async () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <LayoutDisplaySection
        sendMessage={send}
        layoutDisplaySettings={{ showDate: true }}
      />,
    );
    fireEvent.click(screen.getByTestId('layout-display-show-date'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('layoutDisplay:set', {
        showDate: false,
      });
    });
  });

  it('layoutDisplaySettings 未取得時は既定で showDate=true (Replicant 初期化前から ON 既定)', () => {
    render(
      <LayoutDisplaySection
        sendMessage={vi.fn()}
        layoutDisplaySettings={undefined}
      />,
    );
    const checkbox = screen.getByTestId('layout-display-show-date');
    if (checkbox instanceof HTMLInputElement) {
      expect(checkbox.checked).toBe(true);
    }
  });
});
