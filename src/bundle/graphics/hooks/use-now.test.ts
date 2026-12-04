import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useNow } from '@/bundle/graphics/hooks/use-now';

describe('useNow', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    // useFakeTimers + setInterval を残したまま cleanup() を走らせると unmount 後の
    // タイマー後始末で副作用が残るため、real timers に戻した上で React Testing Library の
    // 自動 cleanup を明示登録する。
    vi.useRealTimers();
    cleanup();
  });

  // setInterval(callback, 1000) の drift で「秒スキップ」「同秒連続」が出る問題を
  // setTimeout 連鎖 + 整境界 align で解消したことを担保する。
  describe('defaultScheduler の整境界 align 挙動', () => {
    it('起動が秒境界の途中(250ms 経過)の場合、初回 tick は次秒境界(残 750ms)に揃う', () => {
      // 系統時刻を 10:00:00.250 に固定 → 次秒境界 10:00:01.000 まで 750ms。
      vi.setSystemTime(new Date(2026, 5, 21, 10, 0, 0, 250));
      const nowFn = vi.fn<() => Date>(() => new Date());

      const { result } = renderHook(() => useNow({ now: nowFn }));
      expect(result.current).toEqual(new Date(2026, 5, 21, 10, 0, 0, 250));
      // マウント時の初回評価(useState 初期化)で 1 回
      expect(nowFn).toHaveBeenCalledTimes(1);

      // 境界手前(残 500ms)までは tick callback は発火しない
      act(() => {
        vi.advanceTimersByTime(250);
      });
      expect(nowFn).toHaveBeenCalledTimes(1);

      // 残り 500ms 進めて累計 750ms → 秒境界到達で 1 回目の callback 発火
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(nowFn).toHaveBeenCalledTimes(2);
      expect(result.current).toEqual(new Date(2026, 5, 21, 10, 0, 1));

      // 以降は次境界まで 1000ms 残るため、1000ms ごとに 1 回ずつ発火(drift 無し)
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(nowFn).toHaveBeenCalledTimes(3);
      expect(result.current).toEqual(new Date(2026, 5, 21, 10, 0, 2));
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(nowFn).toHaveBeenCalledTimes(4);
      expect(result.current).toEqual(new Date(2026, 5, 21, 10, 0, 3));
    });

    it('起動が秒境界ピッタリ(0ms)の場合、初回 tick は 1 秒後(次秒境界)に発火する', () => {
      vi.setSystemTime(new Date(2026, 5, 21, 10, 0, 0, 0));
      const nowFn = vi.fn<() => Date>(() => new Date());

      renderHook(() => useNow({ now: nowFn }));
      expect(nowFn).toHaveBeenCalledTimes(1);

      // 999ms 進めても境界(1000ms 後)に未到達なので発火しない
      act(() => {
        vi.advanceTimersByTime(999);
      });
      expect(nowFn).toHaveBeenCalledTimes(1);

      // 残り 1ms で境界到達 → 発火
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(nowFn).toHaveBeenCalledTimes(2);
    });

    it('連続 5 秒進行で各秒境界ごとに 1 回ずつ callback が呼ばれ、累積 drift が出ない', () => {
      vi.setSystemTime(new Date(2026, 5, 21, 10, 0, 0, 0));
      const nowFn = vi.fn<() => Date>(() => new Date());

      renderHook(() => useNow({ now: nowFn }));
      // マウント時 1 回 + その後 5 秒で 5 回 = 計 6 回
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(nowFn).toHaveBeenCalledTimes(1 + 5);
    });

    it('unmount 後は pending タイマーが発火しても callback が走らない(AbortSignal 早期 return)', () => {
      vi.setSystemTime(new Date(2026, 5, 21, 10, 0, 0, 0));
      const nowFn = vi.fn<() => Date>(() => new Date());

      const { unmount } = renderHook(() =>
        useNow({ now: nowFn }),
      );
      expect(nowFn).toHaveBeenCalledTimes(1);

      unmount();
      // unmount 後に十分時間を進めても callback は signal.aborted で no-op
      act(() => {
        vi.advanceTimersByTime(10_000);
      });
      expect(nowFn).toHaveBeenCalledTimes(1);
    });
  });
});
