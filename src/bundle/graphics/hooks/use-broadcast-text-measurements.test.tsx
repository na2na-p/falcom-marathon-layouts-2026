import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useBroadcastTextMeasurements } from '@/bundle/graphics/hooks/use-broadcast-text-measurements';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('放送文字の幅計測', () => {
  it('初回・内容変更・領域のリサイズ・フォント準備で再計測し、解除後の通知を無視する', async () => {
    const content = document.createElement('span');
    const container = document.createElement('div');
    const textWidth = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200);
    const containerWidth = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100);
    const observe = vi.fn<(element: unknown) => void>();
    const disconnect = vi.fn();
    const resize = vi.fn<(callback: ResizeObserverCallback) => void>();
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) { resize(callback); }
      readonly observe = observe;
      readonly disconnect = disconnect;
    });
    const frames = vi.fn<(callback: FrameRequestCallback) => number>(() => 1);
    const cancel = vi.fn();
    vi.stubGlobal('requestAnimationFrame', frames);
    vi.stubGlobal('cancelAnimationFrame', cancel);
    const view = renderHook(({ text }) => useBroadcastTextMeasurements({
      contentElement: content, containerElement: container, measurementKey: text, observeFonts: true,
    }), { initialProps: { text: '曲名' } });
    await act(async () => { await document.fonts.ready; });
    expect(view.result.current).toEqual({ contentWidth: 200, containerWidth: 100 });
    expect(observe.mock.calls.map(([element]) => element)).toEqual([container, content]);
    textWidth.mockReturnValue(300);
    act(() => { frames.mock.calls[0]?.[0](0); });
    expect(view.result.current.contentWidth).toBe(300);
    containerWidth.mockReturnValue(400);
    const observer = new ResizeObserver(() => undefined);
    act(() => { resize.mock.calls[0]?.[0]([], observer); });
    expect(view.result.current.containerWidth).toBe(400);
    textWidth.mockReturnValue(500);
    view.rerender({ text: '次の曲名' });
    act(() => { frames.mock.calls.at(-1)?.[0](0); });
    expect(view.result.current.contentWidth).toBe(500);
    view.unmount();
    const reads = textWidth.mock.calls.length;
    act(() => { resize.mock.calls[0]?.[0]([], observer); });
    expect(textWidth).toHaveBeenCalledTimes(reads);
    expect(cancel).toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalled();
  });
});
