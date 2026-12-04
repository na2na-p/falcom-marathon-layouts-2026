import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ClientReplicantLike } from '@/application/replicant-subscription';
import { useReplicant } from '@/bundle/graphics/hooks/use-replicant';

// vitest は既定で globals が無効のため自動 cleanup が走らない。renderHook 間で副作用が
// 残らないよう明示的に afterEach で cleanup を登録する(waiting-screen.test.tsx と同方針)。
afterEach(() => {
  cleanup();
});

// テスト用のスタブ Replicant。change ハンドラ群を保持し、emit で全ハンドラに対し新値を配る。
// off はハンドラを取り除き、unmount 時の購読解除を検証可能にする。
type ReplicantHandler<T> = (newValue: T | undefined) => void;

type StubReplicant<T> = ClientReplicantLike<T> & {
  emit: (newValue: T | undefined) => void;
  listenerCount: () => number;
  setInitialValue: (newValue: T | undefined) => void;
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
      state.handlers.forEach((handler) => {
        handler(newValue);
      });
    },
    listenerCount: (): number => state.handlers.length,
    setInitialValue: (newValue): void => {
      // eslint-disable-next-line functional/immutable-data -- テストスタブの内部状態
      state.value = newValue;
    },
  };
};

describe('useReplicant', () => {
  it('初期値として replicant.value をそのまま返す(declared 前は undefined)', () => {
    const replicant = createStubReplicant<number>();
    const { result } = renderHook(() => useReplicant(replicant));
    expect(result.current).toBeUndefined();
  });

  it('replicant が既に値を保持していれば初回レンダリングで反映する', () => {
    const replicant = createStubReplicant<number>(42);
    const { result } = renderHook(() => useReplicant(replicant));
    expect(result.current).toBe(42);
  });

  it("change 通知を受け取ると最新値で再レンダリングされる", () => {
    const replicant = createStubReplicant<string>('a');
    const { result } = renderHook(() => useReplicant(replicant));
    expect(result.current).toBe('a');

    act(() => {
      replicant.emit('b');
    });
    expect(result.current).toBe('b');

    act(() => {
      replicant.emit(undefined);
    });
    expect(result.current).toBeUndefined();
  });

  it('mount 時に on を、unmount 時に off を呼び出して購読を解除する(リーク防止)', () => {
    const replicant = createStubReplicant<number>(0);
    const onSpy = vi.spyOn(replicant, 'on');
    const offSpy = vi.spyOn(replicant, 'off');

    const { unmount } = renderHook(() => useReplicant(replicant));
    expect(onSpy).toHaveBeenCalledTimes(1);
    expect(replicant.listenerCount()).toBe(1);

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

      // 100 回 render を回し、毎回新しい stub を渡す(誤実装シミュレーション)。
      // useReplicant は useRef で初回 replicant をピン留めしているため、後続の
      // 別 instance に on を積まず、初回 instance の listenerCount=1 を維持する。
      Array.from({ length: 100 }, (_, i) => i).forEach((i) => {
        rerender({ replicant: createStubReplicant<number>(i) });
      });

      expect(initial.listenerCount()).toBe(1);

      unmount();
      expect(initial.listenerCount()).toBe(0);
    });
  });
});
