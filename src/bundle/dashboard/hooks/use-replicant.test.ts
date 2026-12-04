import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ClientReplicantLike } from '@/application/replicant-subscription';
import { useReplicant } from '@/bundle/dashboard/hooks/use-replicant';

afterEach(() => {
  cleanup();
});

// graphics/hooks/use-replicant.test.ts と同方針の stub。dashboard 側で独立に持つ理由は
type ReplicantHandler<T> = (newValue: T | undefined) => void;

type StubReplicant<T> = ClientReplicantLike<T> & {
  emit: (newValue: T | undefined) => void;
  listenerCount: () => number;
};

const createStubReplicant = <T,>(
  initial?: T,
): StubReplicant<T> => {
  const initialHandlers: readonly ReplicantHandler<T>[] = [];
  const state = {
    value: initial,
    handlers: initialHandlers,
  };

  return {
    get value(): T | undefined {
      return state.value;
    },
    on: (_event, handler): void => {
      // eslint-disable-next-line functional/immutable-data -- テストスタブの内部状態
      state.handlers = [...state.handlers, handler];
    },
    off: (_event, handler): void => {
      // eslint-disable-next-line functional/immutable-data -- テストスタブの内部状態
      state.handlers = state.handlers.filter((h) => h !== handler);
    },
    emit: (newValue): void => {
      // eslint-disable-next-line functional/immutable-data -- テストスタブの内部状態
      state.value = newValue;
      state.handlers.forEach((h) => { h(newValue); });
    },
    listenerCount: (): number => state.handlers.length,
  };
};

describe('useReplicant(dashboard)', () => {
  it('declared 前(value=undefined)は undefined を返す', () => {
    const replicant = createStubReplicant<number>();
    const { result } = renderHook(() => useReplicant(replicant));
    expect(result.current).toBeUndefined();
  });

  it('replicant 初期値を即時に反映する', () => {
    const replicant = createStubReplicant<number>(7);
    const { result } = renderHook(() => useReplicant(replicant));
    expect(result.current).toBe(7);
  });

  it('change 通知で最新値が反映される', () => {
    const replicant = createStubReplicant<string>('a');
    const { result } = renderHook(() => useReplicant(replicant));
    act(() => {
      replicant.emit('b');
    });
    expect(result.current).toBe('b');
  });

  it('unmount で購読を解除する(リーク防止)', () => {
    const replicant = createStubReplicant<number>(0);
    const onSpy = vi.spyOn(replicant, 'on');
    const offSpy = vi.spyOn(replicant, 'off');
    const { unmount } = renderHook(() => useReplicant(replicant));
    expect(onSpy).toHaveBeenCalledTimes(1);
    unmount();
    expect(offSpy).toHaveBeenCalledTimes(1);
    expect(replicant.listenerCount()).toBe(0);
  });

  describe('参照不安定耐性', () => {
    it('render 毎に異なる replicant インスタンスを渡しても初回 replicant の listenerCount は 1 を維持する', () => {
      const initial = createStubReplicant<number>(0);
      const { rerender, unmount } = renderHook(
        ({ replicant }: { readonly replicant: ClientReplicantLike<number> }) =>
          useReplicant(replicant),
        { initialProps: { replicant: initial } },
      );
      expect(initial.listenerCount()).toBe(1);

      Array.from({ length: 100 }, (_, i) => i).forEach((i) => {
        rerender({ replicant: createStubReplicant<number>(i) });
      });

      expect(initial.listenerCount()).toBe(1);

      unmount();
      expect(initial.listenerCount()).toBe(0);
    });
  });
});
