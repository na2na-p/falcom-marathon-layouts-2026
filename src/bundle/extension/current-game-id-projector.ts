// currentGameId 射影。
// liveSchedule の active(`status = current` または `closing`)エントリの gameId を表示の一括更新の
// ため別 Replicant currentGameId へ射影する extension 内の projector。closing は走者完走で計測停止
// した直後の枠継続状態で、配信枠を引き続き占有するため「今どのゲームか」は current と同じく該当 game。
// dashboard/graphics 双方で「(対象ゲーム未設定)」表記と timerDisplay の elapsed/status が乖離する
// (走者完走後にタイトル/タイム表示が消える)経路を断つため、本射影は closing も current 同様に扱う。
// 走の合間・next がない・active 不在のときは gameId=null に倒し、graphics は本 Replicant
// を購読することで並べ替え・差し込み・スキップで順序が変わっても「今どのゲームか」を見失わない
//
// 射影は polling ではなくイベント駆動(NodeCG Replicant#on('change'))で再計算する
// (関心の分離・無駄な tick を排除)。timer-display-projector・
// recalculate-scheduler の周期駆動とは別系統で、本射影は live-schedule の
// 変更時にのみ走る。

import type { CurrentGameIdDTO } from '@/application/run-observation-contract';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import { selectActiveEntry } from '@/domain/progress/select-active-entry';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantChangeSource } from '@/infrastructure/replicant/replicant-change-source';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

// NodeCG.Logger 互換の最小契約(本 projector は warn のみ使う)。
// 書込失敗等で配信影響を避けるためサイレントに継続するが、運用観測のため任意でログを許す。
export type CurrentGameIdProjectorLogger = {
  readonly warn: (message: string) => void;
};

type CurrentGameIdProjectorDeps = ErrorReportingDeps & {
  // 購読源泉。live-schedule の変更を契機に current エントリを射影する。
  readonly liveScheduleReplicant: ReplicantChangeSource<LiveScheduleDTO>;
  // 射影出力先 Replicant(本 projector が書き換える唯一の Replicant)。
  readonly currentGameIdReplicant: ReplicantValueStore<CurrentGameIdDTO>;
  // 任意ロガー(欠如時はサイレント)。NodeCG.Logger 互換。
  readonly logger?: CurrentGameIdProjectorLogger;
};

// Symbol.dispose は stop の薄いラッパ(同一参照を流用・timer-display-projector と同方針)。
// using スコープ抜けで自動 stop されること・DisposableStack#use に積めることを構造的に保証する。
// stop は idempotent(二重 stop は no-op)のため、明示 stop と Symbol.dispose の二重呼出も安全。
type CurrentGameIdProjector = Disposable & {
  // change 購読の登録と初回の射影を行う。冪等(多重 start は前ハンドラを off してから再登録)。
  readonly start: () => void;
  // change 購読を解除する。二重 stop は no-op として扱う(防御)。
  readonly stop: () => void;
};

// current 不在の射影値。schemas/currentGameId.json の default と一致する。
const NULL_PROJECTION = { gameId: null } as const satisfies CurrentGameIdDTO;

export const createCurrentGameIdProjector = (
  deps: CurrentGameIdProjectorDeps,
): CurrentGameIdProjector => {
  // on/off ペアの実体ハンドラ参照を保持する(同一インスタンスで off するため必要)。
  // 再代入は start/stop の 1 箇所に閉じ込め、ref オブジェクト経由のスタイルに留める(let 禁止対応)。
  const handlerRef: MutableRef<
    ((newValue: LiveScheduleDTO | undefined) => void) | undefined
  > = {
    current: undefined,
  };

  // 例外を logger.warn に潰す共通ラッパ(初回射影と change ハンドラの両経路で同じ扱い)。
  // Replicant 書込で例外が出ても配信継続のためサイレントに捕捉する(SSOT・他射影への波及防止)。
  const safeProject = (next: LiveScheduleDTO | undefined): void => {
    try {
      if (next === undefined) {
        writeProjection(deps.currentGameIdReplicant, NULL_PROJECTION);
        return;
      }
      // current 不在でも closing(走者完走後の枠継続)が居れば該当 gameId を維持する。
      // closing は配信枠を current と同じく占有するため、dashboard/graphics の「今どのゲームか」は
      // closing で示される game。選定則(current 優先→closing)は selectActiveEntry に集約する
      // (run 画面の現在ゲーム解決と同じ純関数を共有し二重定義を避ける)。
      const gameId = selectActiveEntry(next).gameId;
      writeProjection(
        deps.currentGameIdReplicant,
        gameId === null ? NULL_PROJECTION : { gameId },
      );
    } catch (cause) {
      reportSafely(deps.errorReporter, cause, 'current-game-id-projector');
      const message = cause instanceof Error ? cause.message : String(cause);
      deps.logger?.warn(
        `current-game-id-projector: 射影中に想定外例外 ${message}`,
      );
    }
  };

  const stop = (): void => {
    if (handlerRef.current === undefined) return;
    deps.liveScheduleReplicant.off('change', handlerRef.current);
    // eslint-disable-next-line functional/immutable-data -- 内部状態: change ハンドラ参照解除
    handlerRef.current = undefined;
  };

  return {
    start: (): void => {
      if (handlerRef.current !== undefined) {
        // 多重 start: 前ハンドラを off してから再登録(運用上稀だが防御)。
        deps.liveScheduleReplicant.off('change', handlerRef.current);
      }
      const handler = (newValue: LiveScheduleDTO | undefined): void => {
        safeProject(newValue);
      };
      // eslint-disable-next-line functional/immutable-data -- 内部状態: change ハンドラ参照保持(再代入を 1 箇所に閉じ込め)
      handlerRef.current = handler;
      deps.liveScheduleReplicant.on('change', handler);
      // 初回射影は購読登録と同期して 1 回走らせる(graphics は declared 直後から正しい現在位置を読める)。
      safeProject(deps.liveScheduleReplicant.value);
    },
    stop,
    // Symbol.dispose は stop と同一実体(using スコープ抜け・DisposableStack#use での自動 dispose 用)。
    [Symbol.dispose]: stop,
  };
};

// Replicant への書込は SDK 境界の mutation のため eslint-disable する
// (timer-display-projector と同方針)。
const writeProjection = (
  replicant: ReplicantValueStore<CurrentGameIdDTO>,
  next: CurrentGameIdDTO,
): void => {
  // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant API は .value への代入で永続化する仕様(外部 SDK 境界)
  replicant.value = next;
};
