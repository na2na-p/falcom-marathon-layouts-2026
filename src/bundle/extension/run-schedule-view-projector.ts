// runScheduleView 射影。single / race の配信画面が参照する「進行凍結ビュー」を供給する projector。
// liveSchedule は dashboard 編集(バックアップ差し込み・並べ替え・スキップ・時刻/準備時間の手動上書き)や
// 10 秒周期の開始予定時刻再計算で頻繁に変わるが、single / race は「次の Run へ進行するまで変更前の
// スケジュール表示を維持する」要件のため、liveSchedule を直接購読させない。
//
// 本 projector は liveSchedule の change を購読し、active エントリ(current 優先→無ければ closing)の
// gameId が前回発行値から変わった瞬間だけ liveSchedule の snapshot を runScheduleView へ発行する。
// active gameId 不変の編集・再計算は発行契機にならないため自動的に無視され、凍結ビューが維持される。
//
// scheduledStartTime の凍結について: 発行する snapshot 内の scheduledStartTime は進行時点の値で固まり、
// Run 中は再計算が反映されない(active gameId が変わるまで発行しないため)。single / race は時刻を
// 表示しないため現状実害はない。時刻表示を持つ画面を凍結ビューに乗せる場合はこの制約を再検討する。

import type { MutableRef } from '@/bundle/extension/mutable-ref';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import { selectActiveEntry } from '@/domain/progress/select-active-entry';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { copyProgressEntrySnapshot } from '@/infrastructure/replicant/copy-progress-entry-snapshot';
import type { ReplicantChangeSource } from '@/infrastructure/replicant/replicant-change-source';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

// runScheduleView は liveSchedule と同型の凍結 snapshot(LiveScheduleDTO を再利用)。
type RunScheduleViewDTO = LiveScheduleDTO;

// NodeCG.Logger 互換の最小契約(本 projector は warn のみ使う)。
// 書込失敗等で配信影響を避けるためサイレントに継続するが、運用観測のため任意でログを許す。
type RunScheduleViewProjectorLogger = {
  readonly warn: (message: string) => void;
};

type RunScheduleViewProjectorDeps = ErrorReportingDeps & {
  // 購読源泉。liveSchedule の変更を契機に凍結判定を行う。
  readonly liveScheduleReplicant: ReplicantChangeSource<LiveScheduleDTO>;
  // 射影出力先 Replicant(本 projector が書き換える唯一の Replicant・永続値の seed 源泉も兼ねる)。
  readonly runScheduleViewReplicant: ReplicantValueStore<RunScheduleViewDTO>;
  // 任意ロガー(欠如時はサイレント)。NodeCG.Logger 互換。
  readonly logger?: RunScheduleViewProjectorLogger;
};

// Symbol.dispose は stop の薄いラッパ(current-game-id-projector と同方針)。
// using スコープ抜けで自動 stop されること・DisposableStack#use に積めることを構造的に保証する。
type RunScheduleViewProjector = Disposable & {
  readonly start: () => void;
  readonly stop: () => void;
};

export const createRunScheduleViewProjector = (
  deps: RunScheduleViewProjectorDeps,
): RunScheduleViewProjector => {
  // on/off ペアの実体ハンドラ参照(同一インスタンスで off するため必要・current-game-id-projector と同構造)。
  const handlerRef: MutableRef<
    ((newValue: LiveScheduleDTO | undefined) => void) | undefined
  > = {
    current: undefined,
  };

  // 前回発行時点の active gameId(active 不在は null)。null も発行済み値として追跡し、
  // X→null / null→X のどちらの遷移でも発行契機とする。start で永続 runScheduleView から seed する。
  const lastActiveGameIdRef: MutableRef<string | null> = { current: null };

  // active gameId が前回発行値から変わったときだけ snapshot を発行する。不変なら凍結ビューを維持する。
  // 発行値は深いクローンにする(NodeCG サーバー内のオブジェクト参照共有により、凍結後の liveSchedule
  // 編集がビューへ波及するのを防ぐ)。例外は logger.warn に潰して配信を継続する。
  const safeProject = (next: LiveScheduleDTO): void => {
    try {
      const nextActiveGameId = selectActiveEntry(next).gameId;
      if (nextActiveGameId === lastActiveGameIdRef.current) return;
      // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant API は .value への代入で永続化する仕様(外部 SDK 境界・current-game-id-projector と同方針)
      deps.runScheduleViewReplicant.value = { entries: next.entries.map(copyProgressEntrySnapshot) };
      // eslint-disable-next-line functional/immutable-data -- 内部状態: 前回発行値の追跡(再代入を 1 箇所に閉じ込め)
      lastActiveGameIdRef.current = nextActiveGameId;
    } catch (cause) {
      reportSafely(deps.errorReporter, cause, 'run-schedule-view-projector');
      const message = cause instanceof Error ? cause.message : String(cause);
      deps.logger?.warn(
        `run-schedule-view-projector: 射影中に想定外例外 ${message}`,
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
      // 追跡変数は永続 runScheduleView の active gameId から seed する。
      // 無条件初回射影をすると、凍結中に nodecg 再起動が挟まった瞬間に編集済み liveSchedule が
      // 凍結ビューへ流れ込み要件が破れるため、seed 値と現行 live の active が食い違うときだけ発行する。
      // eslint-disable-next-line functional/immutable-data -- 内部状態: 永続ビューからの seed(再代入を 1 箇所に閉じ込め)
      lastActiveGameIdRef.current = selectActiveEntry(
        deps.runScheduleViewReplicant.value,
      ).gameId;

      const handler = (newValue: LiveScheduleDTO | undefined): void => {
        // 未ロード等の undefined は無視する(凍結ビューを undefined で潰さない)。
        if (newValue === undefined) return;
        safeProject(newValue);
      };
      // eslint-disable-next-line functional/immutable-data -- 内部状態: change ハンドラ参照保持(再代入を 1 箇所に閉じ込め)
      handlerRef.current = handler;
      deps.liveScheduleReplicant.on('change', handler);

      // 起動時の照合。liveSchedule 未ロード(undefined)なら発行せず、後続 change に委ねる。
      const current = deps.liveScheduleReplicant.value;
      if (current !== undefined) safeProject(current);
    },
    stop,
    // Symbol.dispose は stop と同一実体(using スコープ抜け・DisposableStack#use での自動 dispose 用)。
    [Symbol.dispose]: stop,
  };
};
