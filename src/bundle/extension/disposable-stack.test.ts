// 自前 DisposableStack(Node 22 互換 polyfill)の単体テスト。
// ReferenceError: DisposableStack is not defined の根因対策として、
// global DisposableStack の代わりに本実装を使う前提で 5 観点を検証する:
//  1. use の戻り値が引数と同一参照(チェイン用途)
//  2. dispose で Symbol.dispose が起動逆順に呼ばれる
//  3. 二重 dispose は no-op(冪等)
//  4. use after dispose は ReferenceError
//  5. dispose 中の例外は全件呼び切ってから集約(0/1/2+ で挙動が分かれる)
//
// 既存 lifecycle component (timer-display-projector / recalculate-scheduler /
// current-game-id-projector) 側の DisposableStack 連携は本ファイルではなく各
// component test で検証している(本テストは polyfill 単体に閉じる)。

import { describe, expect, it, vi } from 'vitest';

import { DisposableStack } from '@/bundle/extension/disposable-stack';
import type { MutableRef } from '@/bundle/extension/mutable-ref';

describe('DisposableStack (Node 22 互換 polyfill)', () => {
  describe('use の戻り値', () => {
    it('引数の disposable をそのまま返す(チェイン用途で `const x = stack.use(...)` を許容する)', () => {
      const stack = new DisposableStack();
      const disposable = { [Symbol.dispose]: vi.fn() };

      const returned = stack.use(disposable);

      expect(returned).toBe(disposable);
    });
  });

  describe('dispose の順序', () => {
    it('use 順(起動順)に登録された disposable を起動逆順で [Symbol.dispose] する', () => {
      const order: MutableRef<readonly string[]> = { current: [] };
      const recorder = (name: string) => (): void => {
        // eslint-disable-next-line functional/immutable-data -- テスト境界: 呼出順を観測するため current を非破壊更新
        order.current = [...order.current, name];
      };
      const stack = new DisposableStack();
      stack.use({ [Symbol.dispose]: recorder('first') });
      stack.use({ [Symbol.dispose]: recorder('second') });
      stack.use({ [Symbol.dispose]: recorder('third') });

      stack.dispose();

      // 起動順: first → second → third。逆順 dispose: third → second → first。
      expect(order.current).toEqual(['third', 'second', 'first']);
    });

    it('use を 1 度も呼ばずに dispose しても例外を投げない(no-op)', () => {
      const stack = new DisposableStack();

      expect(() => {
        stack.dispose();
      }).not.toThrow();
    });
  });

  describe('Symbol.dispose と dispose の等価性', () => {
    it('[Symbol.dispose]() は dispose() と同じ結果を生む(using 構文経由でも逆順 dispose が走る)', () => {
      const order: MutableRef<readonly string[]> = { current: [] };
      const recorder = (name: string) => (): void => {
        // eslint-disable-next-line functional/immutable-data -- テスト境界: 呼出順を観測するため current を非破壊更新
        order.current = [...order.current, name];
      };
      const stack = new DisposableStack();
      stack.use({ [Symbol.dispose]: recorder('a') });
      stack.use({ [Symbol.dispose]: recorder('b') });

      stack[Symbol.dispose]();

      expect(order.current).toEqual(['b', 'a']);
    });

    it('using 宣言のスコープ抜けで自動 dispose される(TypeScript 5.2+ explicit resource management)', () => {
      const disposeSpy = vi.fn();

      {
        using stack = new DisposableStack();
        stack.use({ [Symbol.dispose]: disposeSpy });
        expect(disposeSpy).not.toHaveBeenCalled();
      }

      expect(disposeSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('二重 dispose 防止 (冪等)', () => {
    it('dispose を 2 回呼んでも各 disposable の Symbol.dispose は 1 回しか呼ばれない', () => {
      const disposeSpy = vi.fn();
      const stack = new DisposableStack();
      stack.use({ [Symbol.dispose]: disposeSpy });

      stack.dispose();
      stack.dispose();

      expect(disposeSpy).toHaveBeenCalledTimes(1);
    });

    it('dispose 後の [Symbol.dispose]() も追加で呼ばれない(冪等)', () => {
      const disposeSpy = vi.fn();
      const stack = new DisposableStack();
      stack.use({ [Symbol.dispose]: disposeSpy });

      stack.dispose();
      stack[Symbol.dispose]();

      expect(disposeSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('dispose 後の use 禁止', () => {
    it('dispose 済みの stack に use すると ReferenceError(TC39 仕様と整合)', () => {
      const stack = new DisposableStack();
      stack.dispose();

      expect(() => {
        stack.use({ [Symbol.dispose]: vi.fn() });
      }).toThrow(ReferenceError);
    });

    it('use の拒否は disposable を登録せず、後続 dispose にも残骸を残さない', () => {
      const disposeSpy = vi.fn();
      const stack = new DisposableStack();
      stack.dispose();

      try {
        stack.use({ [Symbol.dispose]: disposeSpy });
      } catch {
        // ReferenceError は上の it で検証済みのため握り潰す。
      }
      stack.dispose();

      // 拒否された use の Symbol.dispose は呼ばれていないこと。
      expect(disposeSpy).not.toHaveBeenCalled();
    });
  });

  describe('dispose 中の例外集約', () => {
    it('1 つの disposable が throw しても他の disposable は全件呼び切る(Promise.allSettled 風)', () => {
      const earlySpy = vi.fn();
      const lateSpy = vi.fn();
      const stack = new DisposableStack();
      // use 順: early → broken → late。逆順 dispose で late → broken → early。
      stack.use({ [Symbol.dispose]: earlySpy });
      stack.use({
        [Symbol.dispose]: (): void => {
          throw new Error('broken disposable');
        },
      });
      stack.use({ [Symbol.dispose]: lateSpy });

      expect(() => {
        stack.dispose();
      }).toThrow('broken disposable');

      // broken の前後にあった disposable は throw 後も呼ばれていること。
      expect(lateSpy).toHaveBeenCalledTimes(1);
      expect(earlySpy).toHaveBeenCalledTimes(1);
    });

    it('複数の dispose が throw した場合は AggregateError で集約される(SuppressedError の最小代替)', () => {
      const stack = new DisposableStack();
      stack.use({
        [Symbol.dispose]: (): void => {
          throw new Error('first error');
        },
      });
      stack.use({
        [Symbol.dispose]: (): void => {
          throw new Error('second error');
        },
      });

      expect(() => {
        stack.dispose();
      }).toThrow(AggregateError);
    });

    it('AggregateError.errors は throw された原因を全件含む', () => {
      const stack = new DisposableStack();
      stack.use({
        [Symbol.dispose]: (): void => {
          throw new Error('first error');
        },
      });
      stack.use({
        [Symbol.dispose]: (): void => {
          throw new Error('second error');
        },
      });

      try {
        stack.dispose();
        expect.fail('AggregateError が投げられるべき');
      } catch (cause) {
        expect(cause).toBeInstanceOf(AggregateError);
        if (cause instanceof AggregateError) {
          const messages = cause.errors.map((error) =>
            error instanceof Error ? error.message : String(error),
          );
          // 逆順 dispose のため second → first の順序で集約される。
          expect(messages).toEqual(['second error', 'first error']);
        }
      }
    });

    it('dispose 例外で throw されても #state.disposed は true に倒れる(二重 dispose 防止フラグ)', () => {
      const stack = new DisposableStack();
      stack.use({
        [Symbol.dispose]: (): void => {
          throw new Error('boom');
        },
      });

      try {
        stack.dispose();
      } catch {
        // 1 件目で throw を確認したのみ。
      }
      // 2 回目の dispose は例外を再現せず no-op で返ること(disposed フラグが効いている)。
      expect(() => {
        stack.dispose();
      }).not.toThrow();
    });
  });
});
