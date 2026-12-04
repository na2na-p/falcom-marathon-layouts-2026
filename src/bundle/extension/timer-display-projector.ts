import type { ActiveRunDTO, TimerDisplayDTO } from '@/application/run-observation-contract';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import { createGameId } from '@/domain/game/game-id';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import { isCurrentOrClosing } from '@/domain/progress/progress-status';
import type { RunRepository } from '@/domain/repository/run-repository';
import { isOk } from '@/domain/shared/result';
import { createWallClockTime } from '@/domain/time/wall-clock-time';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantChangeSource } from '@/infrastructure/replicant/replicant-change-source';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

// NodeCG.Logger 互換の最小契約(本 projector は warn のみ使う)。
// 取得失敗時に SSOT を保つため tick はサイレントに skip するが、運用観測のため任意でログを許す。
type TimerDisplayProjectorLogger = {
  readonly warn: (message: string) => void;
};

// setInterval/clearInterval のハンドル型は環境依存(Node=NodeJS.Timeout/browser=number/テスト=任意)。
// 同一の generic 型変数で setInterval の戻り値と clearInterval の引数を結ぶことで、
// 呼出側(本番=globalThis.setInterval/テスト=vi.fn() 等)の実型をそのまま伝播させ、`as` を不要にする。
type TimerDisplayProjectorDeps<TIntervalHandle = unknown> = ErrorReportingDeps & {
  // 活性 Run の Replicant。currentGameId 源泉として gameId を取り出す(簡易版)。
  readonly activeRunReplicant: ReplicantChangeSource<ActiveRunDTO>;
  // 進行射影(ProgressEntry の active=current/closing 判定で「完全停止」を見極めるため必須)。
  // activeRun.run が null でも closing(走者完走後の枠継続)が居れば前回 elapsed/gameId/status を保持する。
  readonly liveScheduleReplicant: ReplicantChangeSource<LiveScheduleDTO>;
  // Run 集約復元窓口(activeRun と同じ Replicant を読むが、復元と不変条件検証は repository に集約)。
  readonly runRepository: RunRepository;
  // 射影出力先 Replicant(本 projector が書き換える唯一の Replicant)。
  readonly timerDisplayReplicant: ReplicantValueStore<TimerDisplayDTO>;
  // タイマー API(テスト fake timers を許容するため DI 経由で受ける)。
  readonly setInterval: (callback: () => void, ms: number) => TIntervalHandle;
  readonly clearInterval: (handle: TIntervalHandle) => void;
  // 壁時計時刻供給(ISO 8601・テストで固定化可能)。
  readonly dateNow: () => string;
  // 任意ロガー(欠如時はサイレント)。NodeCG.Logger 互換。
  readonly logger?: TimerDisplayProjectorLogger;
};

// Symbol.dispose は stop の薄いラッパ(同一参照を流用)。
// using スコープ抜けで自動 stop されること・DisposableStack#use に積めることを構造的に保証する。
// stop は idempotent(二重 stop は no-op)のため、明示 stop と Symbol.dispose の二重呼出も安全。
type TimerDisplayProjector = Disposable & {
  readonly start: () => void;
  readonly stop: () => void;
};

// 走前/走無しの初期値。schemas/timerDisplay.json の default と一致する。
const DEFAULT_DISPLAY = {
  gameId: null,
  elapsedSeconds: 0,
  status: 'notStarted',
} as const satisfies TimerDisplayDTO;

// 毎秒の射影周期(性能要件・Duration が整数秒であることと整合)。
const TICK_INTERVAL_MS = 1000;

// 即時射影の最小依存(handler から master 操作直後に呼ぶ経路用・周期タイマー API を要求しない)。
// 周期 tick と同じ書込ロジックを共有しつつ、setInterval/clearInterval を要求しない点だけが違う。
export type ProjectTimerDisplayDeps = {
  readonly activeRunReplicant: ReplicantValueStore<ActiveRunDTO>;
  // 進行射影(active=current/closing 判定で「完全停止」を見極めるため必須)。
  readonly liveScheduleReplicant: ReplicantValueStore<LiveScheduleDTO>;
  readonly runRepository: RunRepository;
  readonly timerDisplayReplicant: ReplicantValueStore<TimerDisplayDTO>;
  readonly dateNow: () => string;
  readonly logger?: TimerDisplayProjectorLogger;
};

// LiveSchedule.entries の中に active(current/closing)が含まれるかを判定する。
// closing は走者完走後の枠継続状態で、配信枠は引き続き同じ game が占有する。
// activeRun.run が一時的に欠落しても active が居れば前回 elapsed/gameId/status をそのまま保持し、
// dashboard 表示が「(対象ゲーム未設定) --:-- 停止」に化けて完走タイムが消える経路を断つ。
const hasActiveEntry = (schedule: LiveScheduleDTO | undefined): boolean =>
  schedule?.entries.some((entry) => isCurrentOrClosing(entry.status)) ?? false;

// activeRun と now から TimerDisplayDTO 1 件を算出して Replicant へ即時書込する。
// 周期 tick と同じ条件分岐 (run 不在 → DEFAULT_DISPLAY / GameId 不正 / Run 取得失敗等 → skip + warn)
// を共有し、SSOT(Run 集約)から派生した値を timerDisplay Replicant に流し込む。
// 戻り値: 書込まで到達したら true・skip(取得失敗等で書込不可)なら false。
export const projectTimerDisplayNow = (
  deps: ProjectTimerDisplayDeps,
): boolean => {
  const wrapper = deps.activeRunReplicant.value;
  // activeRun が落ちている / 空(Replicant 未宣言・走無し・gameId 空)場合の分岐。
  // 完全停止 (= LiveSchedule に active=current/closing が居ない) のときだけ DEFAULT_DISPLAY に倒し、
  // closing(走者完走後の枠継続)中は前回の elapsed/gameId/status をそのまま保持する。
  // 後者を倒してしまうと「(対象ゲーム未設定) --:-- 停止」表示で完走タイムが配信側から消える。
  if (wrapper?.run == null || wrapper.run.gameId === '') {
    if (hasActiveEntry(deps.liveScheduleReplicant.value)) {
      // closing(または何らかの理由で activeRun が一時欠落した current)中は timerDisplay を維持する。
      // 書き換えないことで dashboard/graphics が見ている前回値(完走 elapsed/gameId/status=finished)が
      // そのまま流れ続け、次の current 切替で改めて正しい値に上書きされる。
      return false;
    }
    writeDisplay(deps.timerDisplayReplicant, DEFAULT_DISPLAY);
    return true;
  }
  const gameIdResult = createGameId(wrapper.run.gameId);
  if (!isOk(gameIdResult)) {
    deps.logger?.warn(
      `timer-display-projector: gameId 復元失敗 ${gameIdResult.error.message}`,
    );
    return false;
  }
  const runResult = deps.runRepository.findByGameId(gameIdResult.data);
  if (!isOk(runResult)) {
    deps.logger?.warn(
      `timer-display-projector: Run 取得失敗 ${runResult.error.message}`,
    );
    return false;
  }
  const run = runResult.data;
  if (run === undefined) {
    writeDisplay(deps.timerDisplayReplicant, DEFAULT_DISPLAY);
    return true;
  }
  const nowResult = createWallClockTime(deps.dateNow());
  if (!isOk(nowResult)) {
    deps.logger?.warn(
      `timer-display-projector: dateNow が ISO 8601 でない(${nowResult.error.message})`,
    );
    return false;
  }
  const elapsed = run.elapsedAt(nowResult.data);
  writeDisplay(deps.timerDisplayReplicant, {
    gameId: wrapper.run.gameId,
    elapsedSeconds: elapsed,
    status: run.timerStatus,
  });
  return true;
};

// projector を生成する。start/stop で setInterval ハンドルを保持・解放する。
// 多重 start は前ハンドルを解放してから再起動し、二重 stop は no-op として扱う(防御)。
export const createTimerDisplayProjector = <TIntervalHandle>(
  deps: TimerDisplayProjectorDeps<TIntervalHandle>,
): TimerDisplayProjector => {
  // setInterval ハンドルは start/stop で唯一参照されるため、再代入を許す可変フィールド 1 個に閉じる
  // (let 禁止対応として ref オブジェクト経由のスタイルに留める)。
  const handleRef: MutableRef<TIntervalHandle | undefined> = {
    current: undefined,
  };

  // 周期 tick は projectTimerDisplayNow に薄く委譲する(即時射影と同じ条件分岐 / 同じ書込ロジック)。
  // 想定外例外は握り潰して log のみ行い次 tick へ継続する(currentGameId projector の safeProject と同型)。
  // setInterval コールバックの例外を素通しすると uncaughtException でプロセスが落ちるため保護する。
  const tick = (): void => {
    try {
      projectTimerDisplayNow({
        activeRunReplicant: deps.activeRunReplicant,
        liveScheduleReplicant: deps.liveScheduleReplicant,
        runRepository: deps.runRepository,
        timerDisplayReplicant: deps.timerDisplayReplicant,
        dateNow: deps.dateNow,
        ...(deps.logger !== undefined ? { logger: deps.logger } : {}),
      });
    } catch (cause) {
      reportSafely(deps.errorReporter, cause, 'timer-display-projector');
      const message = cause instanceof Error ? cause.message : String(cause);
      deps.logger?.warn(
        `timer-display-projector: 周期 tick 中に想定外例外 ${message}`,
      );
    }
  };

  const stop = (): void => {
    if (handleRef.current === undefined) return;
    deps.clearInterval(handleRef.current);
    deps.activeRunReplicant.off('change', tick);
    deps.liveScheduleReplicant.off('change', tick);
    // eslint-disable-next-line functional/immutable-data -- 内部状態: setInterval ハンドル解除
    handleRef.current = undefined;
  };

  return {
    start: (): void => {
      stop();
      deps.activeRunReplicant.on('change', tick);
      deps.liveScheduleReplicant.on('change', tick);
      // eslint-disable-next-line functional/immutable-data -- 内部状態: setInterval ハンドル保持(再代入を 1 箇所に閉じ込め)
      handleRef.current = deps.setInterval(tick, TICK_INTERVAL_MS);
    },
    stop,
    // Symbol.dispose は stop と同一実体(using スコープ抜け・DisposableStack#use での自動 dispose 用)。
    [Symbol.dispose]: stop,
  };
};

// Replicant への書込は SDK 境界の mutation のため eslint-disable する
// (infrastructure/replicant/* と同方針)。
const writeDisplay = (
  replicant: ReplicantValueStore<TimerDisplayDTO>,
  next: TimerDisplayDTO,
): void => {
  // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant API は .value への代入で永続化する仕様(外部 SDK 境界)
  replicant.value = next;
};
