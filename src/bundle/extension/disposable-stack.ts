// Node 22 環境では DisposableStack が global に存在しない(TC39 Explicit Resource Management の
// global 化は Node 24 から・package.json engines は ">=22 <23")。一方 TypeScript 5.2+ は型のみ
// 提供するため、tsc は通っても runtime で ReferenceError が出る。
// 本 bundle が依存する範囲(use / dispose / [Symbol.dispose])に絞った最小実装を bundle 内部に
// 持つことで Node 22 ランタイムを満たす(move / defer / adopt は本 bundle では未使用)。
//
// TC39 仕様との差分:
// - SuppressedError 連鎖は実装しない。dispose 列で発生した例外は全件呼び切ってから集約し、
//   1 件なら re-throw、2 件以上なら AggregateError でまとめて投げる(本 bundle が必要な最小契約)。
// - use after dispose は ReferenceError で拒否する(TC39 と整合)。

import type { MutableRef } from '@/bundle/extension/mutable-ref';

// 構造的部分型: lib の Disposable と同じ shape を要求する。lifecycle component
// (timer-display-projector / recalculate-scheduler / current-game-id-projector) は
// `Disposable & { start; stop }` を返すため、本 constraint をそのまま満たす。
type DisposableLike = { [Symbol.dispose](): void };

export class DisposableStack implements Disposable {
  // class 内部の不変条件:
  // - #disposables.current は use 順(起動順)に追加され、dispose で toReversed() による起動逆順で呼ぶ。
  // - #disposed.current は二重 dispose を冪等にするフラグ(use 後の dispose を拒否)。
  // private (# field) のため外部からの操作は不可能。内部の push / フラグ更新は
  // 局所的な不変条件として eslint-disable コメントで明示する。
  readonly #disposables: MutableRef<DisposableLike[]> = { current: [] };
  readonly #disposed: MutableRef<boolean> = { current: false };

  use<T extends DisposableLike>(disposable: T): T {
    if (this.#disposed.current) {
      throw new ReferenceError(
        'DisposableStack: 既に dispose 済みの stack には use できません',
      );
    }
    // eslint-disable-next-line functional/immutable-data, no-restricted-syntax -- class 内部の不変条件: 起動順 push を #private に閉じ込め(破壊的だが外部影響なし・concat は O(N^2) になるため不採用)
    this.#disposables.current.push(disposable);
    return disposable;
  }

  dispose(): void {
    if (this.#disposed.current) return;
    // eslint-disable-next-line functional/immutable-data -- class 内部の不変条件: 二重 dispose 防止フラグ
    this.#disposed.current = true;

    // toReversed (非破壊) で起動逆順に並べてから dispose を呼ぶ。
    // 各 dispose の例外は握り潰さず Promise.allSettled 風に全件呼び切り、reduce で純粋関数的に
    // 集約する(let / push を回避)。最終的に件数で投げ分ける(0:no-op / 1:re-throw / 2+:AggregateError)。
    const errors = this.#disposables.current
      .toReversed()
      .reduce<readonly unknown[]>((acc, disposable) => {
        try {
          disposable[Symbol.dispose]();
          return acc;
        } catch (cause) {
          return [...acc, cause];
        }
      }, []);

    if (errors.length === 0) return;
    if (errors.length === 1) {
      // errors.length===1 で errors[0] は必ず存在するが、noUncheckedIndexedAccess 下では
      // 型上 unknown | undefined になる。throw は任意の値を受けるためそのまま投げ直す。
      throw errors[0];
    }
    throw new AggregateError(
      errors,
      'DisposableStack: 複数の dispose で例外が発生しました',
    );
  }

  [Symbol.dispose](): void {
    this.dispose();
  }
}
