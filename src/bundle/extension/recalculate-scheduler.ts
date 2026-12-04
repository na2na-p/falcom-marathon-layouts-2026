// 開始予定時刻のリアルタイム再計算スケジューラ。
// extension が走行中に一定間隔で RecalculateScheduledStartTimeUseCase を呼び、走行中ゲームの
// 実開始アンカーと now の差分から後続ゲームの開始予定時刻を追従させる(スリップ表示)。
// 単発の更新トリガ(進行操作・実開始確定 等)は post-triggers.ts が担うため、本 scheduler は
// 「リアルタイム継続更新」専用の周期駆動 wrapper として責務を分離する(関心の分離)。
//
// timer-display-projector と同パターン:
// - setInterval/clearInterval/dateNow は DI(本番=globalThis・テスト=fake timers/vi.fn)
// - 内部状態はハンドル 1 個に閉じる(handleRef.current)
// - 多重 start は前ハンドルを clearInterval してから再起動(運用上稀だが防御)
// - 二重 stop は no-op
// - 警告の重複を domain(UseCase)側で抑えないのは、UseCase 契約を変えず警告の意味を domain に残すため。
//   毎 tick 同文を出さないのは、EST 未設定のように解消まで何分も同じ警告が返り続けるものがあり、
//   ログが埋まって別の異常が見えなくなるため
//
// 周期は default 10 秒(timer 表示の 1 秒とは別系統)。再計算は I/O と複数集約走査を
// 含むため timer 表示より粗い周期で十分(性能要件・走行中のスリップ反映に十分な解像度)。

import type { RecalculateScheduledStartTimeUseCase } from '@/application/recalculate-scheduled-start-time-use-case';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import { isOk } from '@/domain/shared/result';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';

// NodeCG.Logger 互換の最小契約(本 scheduler は warn のみ使う)。
// 失敗 / 警告は配信影響を避けるためサイレントに継続するが、運用観測のため任意でログを許す。
type RecalculateSchedulerLogger = {
  readonly warn: (message: string) => void;
};

// setInterval/clearInterval のハンドル型は環境依存(Node=NodeJS.Timeout/browser=number/テスト=任意)。
// 同一 generic で setInterval の戻り値と clearInterval の引数を結ぶことで、呼出側の実型を
// そのまま伝播させ as を不要にする(timer-display-projector と同設計)。
type RecalculateSchedulerDeps<TIntervalHandle = unknown> = ErrorReportingDeps & {
  // 周期実行対象。tick 毎に execute({ now }) を呼び、warnings は logger に流す。
  readonly recalculateUseCase: Pick<RecalculateScheduledStartTimeUseCase, 'execute'>;
  // タイマー API(テスト fake timers を許容するため DI 経由で受ける)。
  readonly setInterval: (callback: () => void, ms: number) => TIntervalHandle;
  readonly clearInterval: (handle: TIntervalHandle) => void;
  // 壁時計時刻供給(ISO 8601・テストで固定化可能)。UseCase 入力 now と同表現を返す責務を持つ。
  readonly dateNow: () => string;
  // 任意ロガー(欠如時はサイレント)。NodeCG.Logger 互換。
  readonly logger?: RecalculateSchedulerLogger;
};

// Symbol.dispose は stop の薄いラッパ(同一参照を流用・timer-display-projector と同方針)。
// using スコープ抜けで自動 stop されること・DisposableStack#use に積めることを構造的に保証する。
// stop は idempotent(二重 stop は no-op)のため、明示 stop と Symbol.dispose の二重呼出も安全。
type RecalculateScheduler = Disposable & {
  // intervalMs ごとに recalculateUseCase.execute を呼び始める。多重 start は前ハンドルを解放。
  readonly start: (intervalMs: number) => void;
  // 周期実行を停止する。二重 stop は no-op。
  readonly stop: () => void;
};

// default 周期(10 秒)。走行中のスリップ反映に十分かつ I/O 負荷も低い。
// 呼出側は明示的に intervalMs を渡すため本定数は外部公開して bootstrap で利用する。
export const DEFAULT_RECALCULATE_INTERVAL_MS = 10_000;

export const createRecalculateScheduler = <TIntervalHandle>(
  deps: RecalculateSchedulerDeps<TIntervalHandle>,
): RecalculateScheduler => {
  // setInterval ハンドルは start/stop で唯一参照されるため、再代入を許す可変フィールド 1 個に閉じる
  // (let 禁止対応として ref オブジェクト経由のスタイルに留める・timer-display-projector と同設計)。
  const handleRef: MutableRef<TIntervalHandle | undefined> = {
    current: undefined,
  };

  // 停止や再起動前に始まった Promise の結果でログを出さないよう、中断状態を保持する。
  const controllerRef: MutableRef<AbortController | undefined> = {
    current: undefined,
  };

  // tick ごとに毎回出さないのは、EST 未設定のように運用者が直すまで同じ warnings が返り続けるものがあり、
  // 同文でログが埋まって別の異常が見えなくなるため。
  const lastWarningsRef: MutableRef<string | undefined> = {
    current: undefined,
  };

  // 1 tick の本体。Result.error / warnings は logger.warn に流し、Promise は捨てる
  // (setInterval は fire-and-forget なので未捕捉 rejection を避けるため .catch も装着)。
  // tick 開始時点の controller を捕捉し、Promise 解決時に既に abort 済みなら logger に届けない。
  const tick = (): void => {
    const now = deps.dateNow();
    const tickController = controllerRef.current;
    deps.recalculateUseCase
      .execute({ now })
      .then((result) => {
        // stop / 多重 start 後の inflight 完了はサイレント(logger 着地防止)。
        if (tickController?.signal.aborted === true) return;
        if (!isOk(result)) {
          deps.logger?.warn(
            `recalculate-scheduler: 再計算失敗 ${result.error.message}`,
          );
          return;
        }
        if (result.data.warnings.length > 0) {
          const warnings = result.data.warnings.join(' / ');
          if (warnings !== lastWarningsRef.current) {
            deps.logger?.warn(`recalculate-scheduler: 警告 ${warnings}`);
            // eslint-disable-next-line functional/immutable-data -- 内部状態: 直前に logger へ流した警告を保持
            lastWarningsRef.current = warnings;
          }
        } else {
          // eslint-disable-next-line functional/immutable-data -- 内部状態: 警告が解消したため重複抑止をリセット
          lastWarningsRef.current = undefined;
        }
      })
      .catch((error: unknown) => {
        // Result で包まれない想定外の例外(プログラム不変条件違反)。配信継続のためサイレントに捕捉。
        // stop 後の inflight 例外も同様に logger には流さない。
        if (tickController?.signal.aborted === true) return;
        reportSafely(deps.errorReporter, error, 'recalculate-scheduler');
        const message = error instanceof Error ? error.message : String(error);
        deps.logger?.warn(`recalculate-scheduler: 想定外例外 ${message}`);
      });
  };

  const stop = (): void => {
    if (handleRef.current === undefined) return;
    deps.clearInterval(handleRef.current);
    // eslint-disable-next-line functional/immutable-data -- 内部状態: setInterval ハンドル解除
    handleRef.current = undefined;
    // inflight Promise を「abort 済み」と判定させるため controller を abort する(本体は cancel しない)。
    controllerRef.current?.abort();
    // eslint-disable-next-line functional/immutable-data -- 内部状態: AbortController 参照解除
    controllerRef.current = undefined;
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 停止時の警告重複抑止をリセット
    lastWarningsRef.current = undefined;
  };

  return {
    start: (intervalMs: number): void => {
      if (handleRef.current !== undefined) {
        // 多重 start: 前ハンドルを解放してから再起動する(運用上稀だが防御)。
        // 前の処理結果が再起動後にログへ届くのを防ぐ。
        deps.clearInterval(handleRef.current);
        controllerRef.current?.abort();
      }
      // eslint-disable-next-line functional/immutable-data -- 内部状態: start ごとに警告重複抑止をリセット
      lastWarningsRef.current = undefined;
      // eslint-disable-next-line functional/immutable-data -- 内部状態: 各 start で新規 AbortController を発行
      controllerRef.current = new AbortController();
      // eslint-disable-next-line functional/immutable-data -- 内部状態: setInterval ハンドル保持(再代入を 1 箇所に閉じ込め)
      handleRef.current = deps.setInterval(tick, intervalMs);
    },
    stop,
    // Symbol.dispose は stop と同一実体(using スコープ抜け・DisposableStack#use での自動 dispose 用)。
    [Symbol.dispose]: stop,
  };
};
