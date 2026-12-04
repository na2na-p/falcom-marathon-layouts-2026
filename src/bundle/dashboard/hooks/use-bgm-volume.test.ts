import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
});

beforeEach(() => {
  vi.useFakeTimers();
});

import { useBgmVolume } from '@/bundle/dashboard/hooks/use-bgm-volume';

describe('useBgmVolume', () => {
  it('外部値(externalVolume)で初期化する', () => {
    const onCommit = vi.fn();
    const { result } = renderHook(() =>
      useBgmVolume({ externalVolume: 42, onCommit, debounceMs: 150 }),
    );
    expect(result.current.value).toBe(42);
  });

  it('外部変化(公式アプリ操作)に表示が追従する', () => {
    const onCommit = vi.fn();
    const { result, rerender } = renderHook(
      ({ v }: { readonly v: number }) =>
        useBgmVolume({ externalVolume: v, onCommit, debounceMs: 150 }),
      { initialProps: { v: 10 } },
    );
    expect(result.current.value).toBe(10);

    rerender({ v: 55 });
    expect(result.current.value).toBe(55);
  });

  it('ドラッグ中は外部変化に追従せず表示を凍結し、離した後の新しい外部変化には追従する', () => {
    const onCommit = vi.fn();
    const { result, rerender } = renderHook(
      ({ v }: { readonly v: number }) =>
        useBgmVolume({ externalVolume: v, onCommit, debounceMs: 150 }),
      { initialProps: { v: 10 } },
    );
    act(() => {
      result.current.beginDrag();
    });
    act(() => {
      result.current.setValue(80);
    });
    // ドラッグ中に外部値が変化しても表示はユーザー操作値のまま。
    rerender({ v: 30 });
    expect(result.current.value).toBe(80);

    act(() => {
      result.current.endDrag();
    });
    // 離した直後は古い外部値へ巻き戻らない(80 を維持)。
    expect(result.current.value).toBe(80);

    // 離した後の新しい外部変化には追従する。
    rerender({ v: 45 });
    expect(result.current.value).toBe(45);
  });

  it('範囲外・非整数は 0..100 の整数へ丸める', () => {
    const onCommit = vi.fn();
    const { result } = renderHook(() =>
      useBgmVolume({ externalVolume: 10, onCommit, debounceMs: 150 }),
    );
    act(() => {
      result.current.setValue(130);
    });
    expect(result.current.value).toBe(100);
    act(() => {
      result.current.setValue(-5);
    });
    expect(result.current.value).toBe(0);
    act(() => {
      result.current.setValue(33.7);
    });
    expect(result.current.value).toBe(34);
  });
});
