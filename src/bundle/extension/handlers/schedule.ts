// schedule:goTo / insertBackup / skip / reorder / overridePlan ハンドラ。
// 進行集約への更新操作を受け、対応 UseCase を実行して ack で Result を返す。
// 成功時は再計算を best-effort で連鎖する。ライブミラー書き出しは
// MirroringLiveScheduleRepository decorator が repository.save に連鎖発火するため
// handler では呼ばない (Layer 2: 関心の分離・mirror 漏れバグの構造的解消)。
//
// schedule:goTo は target = 'next' / 'first' / {gameId} と commit (true/false) の組み合わせを扱う:
// - commit=true: 確定。AdvanceProgressUseCase / MoveToGameUseCase を呼んで永続化
// - commit=false: プレビュー。LiveSchedule を in-memory で操作した結果を返し永続化しない

import type { AdvanceFromClosingUseCase } from '@/application/advance-from-closing-use-case';
import type { AdvanceProgressUseCase } from '@/application/advance-progress-use-case';
import type { InsertBackupUseCase } from '@/application/insert-backup-use-case';
import type { MoveToGameUseCase } from '@/application/move-to-game-use-case';
import type { OverridePrepTimeUseCase } from '@/application/override-prep-time-use-case';
import type { OverrideScheduledTimeUseCase } from '@/application/override-scheduled-time-use-case';
import type { PreviewScheduleGoToUseCase } from '@/application/preview-schedule-go-to-use-case';
import { projectScheduleProgressResult } from '@/application/project-schedule-progress-result';
import type { RecalculateScheduledStartTimeUseCase } from '@/application/recalculate-scheduled-start-time-use-case';
import type { ReorderEntriesUseCase } from '@/application/reorder-entries-use-case';
import type { ReturnBackupUseCase } from '@/application/return-backup-use-case';
import type { RewindScheduleUseCase } from '@/application/rewind-schedule-use-case';
import type {
  ProgressResult,
  ScheduleGoToTarget,
  ScheduleMutationResult,
} from '@/application/schedule-operation-contract';
import {
  scheduleAdvanceFromClosingMessage,
  scheduleGoToMessage,
  scheduleInsertBackupMessage,
  scheduleOverridePlanMessage,
  scheduleReorderMessage,
  scheduleReturnBackupMessage,
  scheduleSkipMessage,
} from '@/application/schedule-operation-contract';
import type { SkipEntryUseCase } from '@/application/skip-entry-use-case';
import { triggerRecalculate } from '@/bundle/extension/recalculate-schedule-after-mutation';
import type { AckLike } from '@/bundle/extension/respond';
import { catchInternal, respondAck } from '@/bundle/extension/respond';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';

// 編集系 mutation 後に走る共通後処理 (recalc + 結果組立) の最小依存。
// 全 schedule 編集 factory が「使う UseCase + これ」だけを受け取る形に絞ることで、
// 集約境界違反(他関心の UseCase を握れる状態)を型レベルで排除する。
type ScheduleMutationPostTriggerDeps = ErrorReportingDeps & {
  readonly recalculateScheduledStartTimeUseCase: Pick<RecalculateScheduledStartTimeUseCase, 'execute'>;
  readonly now: () => string;
};

// schedule:goTo 専用。target=first 解決とプレビュー組立のため load() が要る。
// save() 経由のミラー連鎖は decorator が担うため handler は意識しない。
type ScheduleGoToHandlerDeps = ScheduleMutationPostTriggerDeps & {
  readonly advanceProgressUseCase: AdvanceProgressUseCase;
  readonly moveToGameUseCase: MoveToGameUseCase;
  readonly liveScheduleRepository: LiveScheduleRepository;
  readonly previewScheduleGoToUseCase: PreviewScheduleGoToUseCase;
  readonly rewindScheduleUseCase: RewindScheduleUseCase;
  readonly projectTimerDisplay: (now: string) => void;
};

type ScheduleAdvanceFromClosingHandlerDeps =
  ScheduleMutationPostTriggerDeps & {
    readonly advanceFromClosingUseCase: Pick<AdvanceFromClosingUseCase, 'execute'>;
  };

type ScheduleInsertBackupHandlerDeps =
  ScheduleMutationPostTriggerDeps & {
    readonly insertBackupUseCase: Pick<InsertBackupUseCase, 'execute'>;
  };

type ScheduleSkipHandlerDeps = ScheduleMutationPostTriggerDeps & {
  readonly skipEntryUseCase: Pick<SkipEntryUseCase, 'execute'>;
};

type ScheduleReturnBackupHandlerDeps = ScheduleMutationPostTriggerDeps & {
  readonly returnBackupUseCase: ReturnBackupUseCase;
};

type ScheduleReorderHandlerDeps = ScheduleMutationPostTriggerDeps & {
  readonly reorderEntriesUseCase: Pick<ReorderEntriesUseCase, 'execute'>;
};

type ScheduleOverridePlanHandlerDeps =
  ScheduleMutationPostTriggerDeps & {
    readonly overrideScheduledTimeUseCase: OverrideScheduledTimeUseCase;
    readonly overridePrepTimeUseCase: OverridePrepTimeUseCase;
  };

// schedule:goTo — 現在位置の前進/最初へ/任意移動・プレビュー対応。
export const createScheduleGoToHandler =
  (deps: ScheduleGoToHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(async () => {
      const parsed = scheduleGoToMessage.parse(payload);
      if (isErr(parsed)) return parsed;
      const { target, commit } = parsed.data;

      if (!commit) {
        // プレビュー: load → in-memory 操作 → 永続化せず結果のみ返す。
        return deps.previewScheduleGoToUseCase.execute(target);
      }

      // 確定: 対応 UseCase へ振り分け、成功後に snapshot から ProgressResult を組み立てる。
      const opResult = await commitGoTo(deps, target);
      if (isErr(opResult)) return opResult;

      const now = deps.now();
      await triggerRecalculate(deps.recalculateScheduledStartTimeUseCase, now);
      if (target === 'first') deps.projectTimerDisplay(now);
      return readProgressResult(deps.liveScheduleRepository, true);
    }, scheduleGoToMessage.name, deps.errorReporter);
    respondAck(ack, result);
  };

// schedule:advanceFromClosing — 枠継続(closing)を完了に昇格させ次の予定先頭を現在へ昇格させる。
// schedule-panel の closing 行「次へ進める」ボタンから発火。closing 状態以外は VALIDATION で弾かれる。
export const createScheduleAdvanceFromClosingHandler =
  (deps: ScheduleAdvanceFromClosingHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(async () => {
      const parsed = scheduleAdvanceFromClosingMessage.parse(payload);
      if (isErr(parsed)) return parsed;

      const opResult = await deps.advanceFromClosingUseCase.execute({
        gameId: parsed.data.gameId,
      });
      if (isErr(opResult)) return opResult;

      return runRecalc(deps, parsed.data.gameId);
    }, scheduleAdvanceFromClosingMessage.name, deps.errorReporter);
    respondAck(ack, result);
  };

// schedule:insertBackup
export const createScheduleInsertBackupHandler =
  (deps: ScheduleInsertBackupHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(async () => {
      const parsed = scheduleInsertBackupMessage.parse(payload);
      if (isErr(parsed)) return parsed;

      const opResult = await deps.insertBackupUseCase.execute({
        gameId: parsed.data.gameId,
        position: parsed.data.position,
      });
      if (isErr(opResult)) return opResult;

      return runRecalc(deps, parsed.data.gameId);
    }, scheduleInsertBackupMessage.name, deps.errorReporter);
    respondAck(ack, result);
  };

// schedule:skip — action は undo=true/false で skip/unskip を切替。
export const createScheduleSkipHandler =
  (deps: ScheduleSkipHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(async () => {
      const parsed = scheduleSkipMessage.parse(payload);
      if (isErr(parsed)) return parsed;
      const action = parsed.data.undo === true ? 'unskip' : 'skip';
      const opResult = await deps.skipEntryUseCase.execute({
        gameId: parsed.data.gameId,
        action,
      });
      if (isErr(opResult)) return opResult;

      return runRecalc(deps, parsed.data.gameId);
    }, scheduleSkipMessage.name, deps.errorReporter);
    respondAck(ack, result);
  };

export const createScheduleReturnBackupHandler =
  (deps: ScheduleReturnBackupHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(async () => {
      const parsed = scheduleReturnBackupMessage.parse(payload);
      if (isErr(parsed)) return parsed;
      const opResult = await deps.returnBackupUseCase.execute({ gameId: parsed.data.gameId });
      if (isErr(opResult)) return opResult;
      return runRecalc(deps, parsed.data.gameId);
    }, scheduleReturnBackupMessage.name, deps.errorReporter);
    respondAck(ack, result);
  };

// schedule:reorder — 全体操作(affectedGameId=null)。
export const createScheduleReorderHandler =
  (deps: ScheduleReorderHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(async () => {
      const parsed = scheduleReorderMessage.parse(payload);
      if (isErr(parsed)) return parsed;
      const opResult = await deps.reorderEntriesUseCase.execute({
        newOrder: parsed.data.orderedGameIds,
      });
      if (isErr(opResult)) return opResult;

      return runRecalc(deps, null);
    }, scheduleReorderMessage.name, deps.errorReporter);
    respondAck(ack, result);
  };

// schedule:overridePlan — 開始予定時刻と準備時間のいずれか/両方の上書き設定・解除。
// 各項目は tri-state: undefined(キー省略)=変更しない / null=上書きの解除 / 値=上書きの設定。
// 解除は対応 UseCase をキー省略で呼び、UseCase 側の解除委譲(domain の clearOverride 系)へ倒す。
// scheduledStartTime / prepTimeSeconds 両方未指定は VALIDATION。両方指定された場合は
// 開始予定時刻 → 準備時間 の順に逐次実行し、いずれかの失敗時は Result.error を即時伝播して
// 後続を行わない(保存も実施しない)。再計算/ミラー連鎖は両 UseCase 成功後に1回だけ走る。
export const createScheduleOverridePlanHandler =
  (deps: ScheduleOverridePlanHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(async () => {
      const parsed = scheduleOverridePlanMessage.parse(payload);
      if (isErr(parsed)) return parsed;
      const { gameId, scheduledStartTime, prepTimeSeconds } = parsed.data;
      if (scheduledStartTime === undefined && prepTimeSeconds === undefined) {
        return err(
          appError(
            'VALIDATION',
            'schedule:overridePlan: scheduledStartTime/prepTimeSeconds のいずれかを指定してください',
          ),
        );
      }

      if (scheduledStartTime !== undefined) {
        // exactOptionalPropertyTypes: 解除(null)はキー自体を省略して UseCase の解除委譲へ倒す。
        const timeResult =
          scheduledStartTime === null
            ? await deps.overrideScheduledTimeUseCase.execute({ gameId })
            : await deps.overrideScheduledTimeUseCase.execute({
                gameId,
                scheduledStartTime,
              });
        if (isErr(timeResult)) return timeResult;
      }
      if (prepTimeSeconds !== undefined) {
        const prepResult =
          prepTimeSeconds === null
            ? await deps.overridePrepTimeUseCase.execute({ gameId })
            : await deps.overridePrepTimeUseCase.execute({
                gameId,
                prepTimeSeconds,
              });
        if (isErr(prepResult)) return prepResult;
      }

      return runRecalc(deps, gameId);
    }, scheduleOverridePlanMessage.name, deps.errorReporter);
    respondAck(ack, result);
  };

// ── ヘルパ ────────────────────────────────────────────────────

const commitGoTo = async (
  deps: ScheduleGoToHandlerDeps,
  target: ScheduleGoToTarget,
): Promise<Result<void, AppError>> => {
  if (target === 'next') {
    return deps.advanceProgressUseCase.execute();
  }
  if (target === 'first') return deps.rewindScheduleUseCase.execute();
  return deps.moveToGameUseCase.execute({ gameId: target.gameId });
};

// 確定後の Live snapshot から ProgressResult を読み出す。
const readProgressResult = (
  liveScheduleRepository: LiveScheduleRepository,
  committed: boolean,
): Result<ProgressResult, AppError> => {
  const loaded = liveScheduleRepository.load();
  if (isErr(loaded)) return loaded;
  return ok(projectScheduleProgressResult(loaded.data, committed));
};

// 編集系の共通後処理: 再計算を best-effort で実行して試行有無を返す。
// ライブミラー連鎖は MirroringLiveScheduleRepository decorator が UseCase 内 save に
// 連鎖発火するため、本 handler では mirror を呼ばない (Layer 2 で関心の分離)。
// mirrored=true は decorator による mirror 連鎖が必ず試行される構造を表す
// (実書出し失敗は別経路 onMirrorFailure で logger に流す)。
const runRecalc = async (
  deps: ScheduleMutationPostTriggerDeps,
  affectedGameId: string | null,
): Promise<Result<ScheduleMutationResult, AppError>> => {
  const recalculated = await triggerRecalculate(
    deps.recalculateScheduledStartTimeUseCase,
    deps.now(),
  );
  return ok({ affectedGameId, recalculated, mirrored: true });
};
