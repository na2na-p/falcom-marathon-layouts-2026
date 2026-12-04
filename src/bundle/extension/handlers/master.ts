// master:import / master:startAll / master:resetAll ハンドラ。dashboard → extension の master
// shortcut 操作を受け、対応 UseCase を実行して ack で Result を返す。
// master:import: マスタ取込。
// master:startAll: 全走者一斉 Start / 再開 (timerStatus 出し分け・notStarted→start / paused→resume)。
// master:resetAll: 全走者リセット (anchor 破棄 + 全走者 → notStarted)。
// 取込・startAll は実開始時刻基準が変わるため再計算を best-effort で連鎖する。

import type { RecalculateScheduledStartTimeUseCase } from '@/application/recalculate-scheduled-start-time-use-case';
import type { ResetAllRunnersUseCase } from '@/application/reset-all-runners-use-case';
import type { ActiveRunDTO, TimerDisplayDTO } from '@/application/run-observation-contract';
import type { MasterOpResult } from '@/application/runner-timing-contract';
import { masterResetAllMessage, masterStartAllMessage } from '@/application/runner-timing-contract';
import type { StartOrResumeAllRunnersUseCase } from '@/application/start-or-resume-all-runners-use-case';
import { triggerProjectTimerDisplay } from '@/bundle/extension/project-timer-display-after-mutation';
import { triggerRecalculate } from '@/bundle/extension/recalculate-schedule-after-mutation';
import type { AckLike } from '@/bundle/extension/respond';
import { catchInternal, respondAck } from '@/bundle/extension/respond';
import { createGameId } from '@/domain/game/game-id';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';
import { createWallClockTime } from '@/domain/time/wall-clock-time';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

// master:startAll: 全走者一斉 Start / 再開 (timerStatus 出し分け)。
// 走者初期化は current 切替に伴う ensureCurrentRun 内部 trigger で済んでいる前提。
// アンカー生成または paused→running により表示時刻基準が変わるため recalc を連鎖する。
// 加えて per-runner 状態の集約 derived 値 (timerDisplay) を ack を返す前に即時射影し、
// dashboard 側の「ack 受信」と「timerDisplay 反映」を同 tick で並べる
// (▶ button 表示の中間ちらつき防止・atomic batch 相当の見え方を実現する)。
type MasterStartAllHandlerDeps = ErrorReportingDeps & {
  readonly startAllRunnersUseCase: Pick<StartOrResumeAllRunnersUseCase, 'execute'>;
  readonly recalculateScheduledStartTimeUseCase: Pick<RecalculateScheduledStartTimeUseCase, 'execute'>;
  readonly runRepository: RunRepository;
  readonly activeRunReplicant: ReplicantValueStore<ActiveRunDTO>;
  // closing(走者完走後の枠継続)判定で前回 timerDisplay の保持/リセットを切替えるための active 源泉。
  readonly liveScheduleReplicant: ReplicantValueStore<LiveScheduleDTO>;
  readonly timerDisplayReplicant: ReplicantValueStore<TimerDisplayDTO>;
  readonly now: () => string;
};

export const createMasterStartAllHandler =
  (deps: MasterStartAllHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(async () => {
      const parsed = masterStartAllMessage.parse(payload);
      if (isErr(parsed)) return parsed;

      const now = deps.now();
      const opResult = await deps.startAllRunnersUseCase.execute({
        gameId: parsed.data.gameId,
        now,
      });
      if (isErr(opResult)) return opResult;

      await triggerRecalculate(
        deps.recalculateScheduledStartTimeUseCase,
        now,
      );
      triggerProjectTimerDisplay(
        deps.activeRunReplicant,
        deps.liveScheduleReplicant,
        deps.runRepository,
        deps.timerDisplayReplicant,
        now,
      );
      return buildMasterOpResult(deps.runRepository, parsed.data.gameId, now);
    }, masterStartAllMessage.name, deps.errorReporter);
    respondAck(ack, result);
  };

// master:resetAll: 全走者リセット (anchor 破棄 + 全走者 → notStarted)。
// 進行集約には波及しない (Run.reset は schedule を触らない) が、時刻基準が消えるため
// 後続予定の開始時刻表示が変わる可能性があり best-effort で recalc を連鎖する。
// ack 直前に timerDisplay 即時射影で notStarted/elapsedSeconds=0 を流し込み、
// dashboard 側の ↺ button が「ack 後・1s tick 待ちの間」に旧 running ラベルへ
// 戻る経路を消す(master:startAll と対称な atomic batch 相当)。
type MasterResetAllHandlerDeps = ErrorReportingDeps & {
  readonly resetAllRunnersUseCase: Pick<ResetAllRunnersUseCase, 'execute'>;
  readonly recalculateScheduledStartTimeUseCase: Pick<RecalculateScheduledStartTimeUseCase, 'execute'>;
  readonly runRepository: RunRepository;
  readonly activeRunReplicant: ReplicantValueStore<ActiveRunDTO>;
  // closing(走者完走後の枠継続)判定で前回 timerDisplay の保持/リセットを切替えるための active 源泉。
  readonly liveScheduleReplicant: ReplicantValueStore<LiveScheduleDTO>;
  readonly timerDisplayReplicant: ReplicantValueStore<TimerDisplayDTO>;
  readonly now: () => string;
};

export const createMasterResetAllHandler =
  (deps: MasterResetAllHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(async () => {
      const parsed = masterResetAllMessage.parse(payload);
      if (isErr(parsed)) return parsed;

      const now = deps.now();
      const opResult = await deps.resetAllRunnersUseCase.execute({
        gameId: parsed.data.gameId,
      });
      if (isErr(opResult)) return opResult;

      await triggerRecalculate(
        deps.recalculateScheduledStartTimeUseCase,
        now,
      );
      triggerProjectTimerDisplay(
        deps.activeRunReplicant,
        deps.liveScheduleReplicant,
        deps.runRepository,
        deps.timerDisplayReplicant,
        now,
      );
      return buildMasterOpResult(deps.runRepository, parsed.data.gameId, now);
    }, masterResetAllMessage.name, deps.errorReporter);
    respondAck(ack, result);
  };

// ── ヘルパ ────────────────────────────────────────────────────

// 操作直後の Run snapshot から MasterOpResult を組み立てる。Run 不在は INTERNAL (操作直後の消失は
// 構造的に起き得ない想定)。
const buildMasterOpResult = (
  runRepository: RunRepository,
  gameId: string,
  now: string,
): Result<MasterOpResult, AppError> => {
  const gameIdResult = createGameId(gameId);
  if (isErr(gameIdResult)) return gameIdResult;
  const nowResult = createWallClockTime(now);
  if (isErr(nowResult)) return nowResult;
  const foundResult = runRepository.findByGameId(gameIdResult.data);
  if (isErr(foundResult)) return foundResult;
  const run = foundResult.data;
  if (run === undefined) {
    return err(
      appError(
        'INTERNAL',
        `master 操作後に Run が見つかりません(gameId=${gameId})`,
      ),
    );
  }
  return ok({
    gameId,
    status: run.timerStatus,
    elapsedSeconds: run.elapsedAt(nowResult.data),
    actualStartTime: run.anchor?.actualStartTime ?? null,
    startedPerformerIds: run.runnerStates.map((rs) => rs.performerId),
  });
};
