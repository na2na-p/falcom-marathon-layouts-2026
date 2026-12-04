import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DesignInfoBar } from '@/bundle/graphics/components/design-info-bar';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('情報バーのマーキー', () => {
  it('内容が収まるときはアニメーションせず静止表示する', async () => {
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1400);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1100);
    const { rerender } = render(<DesignInfoBar infoBarSettings={{ items: ['長いお知らせ'], displayMode: 'parallel' }} now={0} />);
    await waitFor(() => { expect(screen.getByTestId('design-info-bar-marquee')).toBeTruthy(); });
    width.mockReturnValue(800);
    rerender(<DesignInfoBar infoBarSettings={{ items: ['お知らせ'], displayMode: 'parallel' }} now={0} />);
    await waitFor(() => { expect(screen.queryByTestId('design-info-bar-marquee')).toBeNull(); });
  });

  it('切替後のフェード中はスクロールを維持し、再表示時に先頭から始まる', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: Readonly<Pick<HTMLElement, 'textContent'>>) {
      return this.textContent === '長いお知らせ' ? 1400 : 800;
    });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1100);
    const settings = { items: ['長いお知らせ', '短いお知らせ'], displayMode: 'rotation', rotationIntervalSeconds: 60 } as const;
    const { rerender } = render(<DesignInfoBar infoBarSettings={settings} now={0} />);
    await waitFor(() => { expect(screen.getByTestId('design-info-bar-item-0-marquee')).toBeTruthy(); });
    await act(async () => { await new Promise<void>((resolve) => { requestAnimationFrame(() => { resolve(); }); }); });
    const outgoing = screen.getByTestId('design-info-bar-item-0-marquee');
    vi.useFakeTimers();
    rerender(<DesignInfoBar infoBarSettings={settings} now={60_000} />);
    expect(screen.getByTestId('design-info-bar-item-0-marquee')).toBe(outgoing);
    expect(screen.getByTestId('design-info-bar-item-0').getAttribute('aria-hidden')).toBe('true');
    expect(screen.queryByTestId('design-info-bar-item-1-marquee')).toBeNull();
    act(() => { vi.advanceTimersByTime(600); });
    expect(screen.queryByTestId('design-info-bar-item-0-marquee')).toBeNull();
    rerender(<DesignInfoBar infoBarSettings={settings} now={120_000} />);
    expect(screen.getByTestId('design-info-bar-item-0-marquee')).not.toBe(outgoing);
  });

  it('内容がはみ出すと行全体をマーキー表示する', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1400);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1100);
    render(<DesignInfoBar infoBarSettings={{ items: ['長いお知らせ'], displayMode: 'parallel' }} now={0} />);
    await waitFor(() => { expect(screen.getByTestId('design-info-bar-marquee')).toBeTruthy(); });
    expect(screen.getByTestId('design-info-bar-marquee').getAttribute('style')).toContain('infinite');
  });

  it('rotation の非表示項目はクロスフェード属性を保つ', () => {
    render(
      <DesignInfoBar
        infoBarSettings={{ items: ['表示', '非表示'], displayMode: 'rotation', rotationIntervalSeconds: 60 }}
        now={0}
      />,
    );
    expect(screen.getByTestId('design-info-bar-item-1').getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByTestId('design-info-bar-item-1').getAttribute('style')).toContain('opacity: 0');
  });
});

