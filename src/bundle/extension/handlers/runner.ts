// runner:start / runner:pauseResume / runner:finish / runner:forfeit / runner:edit ハンドラ。
// 走者個別操作 (per-runner) を Run 集約へ橋渡しする。集約全体の波及 (全走者終端→closing) は
// FinishRunnerUseCase / ForfeitRunnerUseCase / EditRunnerResultUseCase の内部で連動する。
// 成功時の射影は操作直後の Run snapshot から組み立てる (集約から直接 toSnapshot を覗く)。
// 再計算は時刻基準が変わる runner:start (アンカー初設定の可能性) でのみ best-effort で連鎖する。

import type { EditRunnerResultUseCase } from '@/application/edit-runner-result-use-case';
import type { FinishRunnerUseCase } from '@/application/finish-runner-use-case';
import type { ForfeitRunnerUseCase } from '@/application/forfeit-runner-use-case';
import type { PauseRunnerUseCase } from '@/application/pause-runner-use-case';
import type { RecalculateScheduledStartTimeUseCase } from '@/application/recalculate-scheduled-start-time-use-case';
import type { ResumeRunnerUseCase } from '@/application/resume-runner-use-case';
import type { RunnerOpResult } from '@/application/runner-timing-contract';
import {
  runnerEditMessage,
  runnerFinishMessage,
  runnerForfeitMessage,
  runnerPauseResumeMessage,
  runnerStartMessage,
} from '@/application/runner-timing-contract';
import type { StartRunnerUseCase } from '@/application/start-runner-use-case';
import { triggerRecalculate } from '@/bundle/extension/recalculate-schedule-after-mutation';
import type { AckLike } from '@/bundle/extension/respond';
import { catchInternal, respondAck } from '@/bundle/extension/respond';
import { createGameId } from '@/domain/game/game-id';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';
import { createWallClockTime } from '@/domain/time/wall-clock-time';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';

// 走者操作後の Run snapshot 解決と壁時計時刻供給の最小依存。
type RunnerOpDeps = ErrorReportingDeps & {
  readonly runRepository: RunRepository;
  readonly now: () => string;
};

// runner:start: 走者個別 Start。アンカー初設定の可能性があるため recalc を連鎖する。
type RunnerStartHandlerDeps = RunnerOpDeps & {
  readonly startRunnerUseCase: Pick<StartRunnerUseCase, 'execute'>;
  readonly recalculateScheduledStartTimeUseCase: Pick<RecalculateScheduledStartTimeUseCase, 'execute'>;
};

// runner:pauseResume: 走者個別 pause/resume。時刻基準は変わらないため recalc は走らない。
type RunnerPauseResumeHandlerDeps = RunnerOpDeps & {
  readonly pauseRunnerUseCase: Pick<PauseRunnerUseCase, 'execute'>;
  readonly resumeRunnerUseCase: Pick<ResumeRunnerUseCase, 'execute'>;
};

// runner:finish: 走者個別完走。全完走で進行が closing に遷移するため recalc を連鎖する。
type RunnerFinishHandlerDeps = RunnerOpDeps & {
  readonly finishRunnerUseCase: Pick<FinishRunnerUseCase, 'execute'>;
  readonly recalculateScheduledStartTimeUseCase: Pick<RecalculateScheduledStartTimeUseCase, 'execute'>;
};

// runner:forfeit: 走者個別リタイア。全終端で進行が closing に遷移するため recalc を連鎖する。
type RunnerForfeitHandlerDeps = RunnerOpDeps & {
  readonly forfeitRunnerUseCase: Pick<ForfeitRunnerUseCase, 'execute'>;
  readonly recalculateScheduledStartTimeUseCase: Pick<RecalculateScheduledStartTimeUseCase, 'execute'>;
};

// runner:edit: 編集 (adjust/revert)。revert で closing→current 戻しが連動するため recalc を連鎖する。
type RunnerEditHandlerDeps = RunnerOpDeps & {
  readonly editRunnerResultUseCase: Pick<EditRunnerResultUseCase, 'execute'>;
  readonly recalculateScheduledStartTimeUseCase: Pick<RecalculateScheduledStartTimeUseCase, 'execute'>;
};

export const createRunnerStartHandler =
  (deps: RunnerStartHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(async () => {
      const parsed = runnerStartMessage.parse(payload);
      if (isErr(parsed)) return parsed;
      const now = deps.now();
      const opResult = await deps.startRunnerUseCase.execute({
        gameId: parsed.data.gameId,
        performerId: parsed.data.performerId,
        now,
      });
      if (isErr(opResult)) return opResult;
      await triggerRecalculate(
        deps.recalculateScheduledStartTimeUseCase,
        now,
      );
      return buildRunnerOpResult(
        deps.runRepository,
        parsed.data.gameId,
        parsed.data.performerId,
        now,
      );
    }, runnerStartMessage.name, deps.errorReporter);
    respondAck(ack, result);
  };

export const createRunnerPauseResumeHandler =
  (deps: RunnerPauseResumeHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(async () => {
      const parsed = runnerPauseResumeMessage.parse(payload);
      if (isErr(parsed)) return parsed;
      const { gameId, performerId, action } = parsed.data;
      const now = deps.now();
      const opResult =
        action === 'pause'
          ? await deps.pauseRunnerUseCase.execute({
              gameId,
              performerId,
              now,
            })
          : await deps.resumeRunnerUseCase.execute({
              gameId,
              performerId,
              now,
            });
      if (isErr(opResult)) return opResult;
      return buildRunnerOpResult(
        deps.runRepository,
        gameId,
        performerId,
        now,
      );
    }, runnerPauseResumeMessage.name, deps.errorReporter);
    respondAck(ack, result);
  };

export const createRunnerFinishHandler =
  (deps: RunnerFinishHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(async () => {
      const parsed = runnerFinishMessage.parse(payload);
      if (isErr(parsed)) return parsed;
      const now = deps.now();
      const opResult = await deps.finishRunnerUseCase.execute({
        gameId: parsed.data.gameId,
        performerId: parsed.data.performerId,
        now,
      });
      if (isErr(opResult)) return opResult;
      await triggerRecalculate(
        deps.recalculateScheduledStartTimeUseCase,
        now,
      );
      return opResult;
    }, runnerFinishMessage.name, deps.errorReporter);
    respondAck(ack, result);
  };

export const createRunnerForfeitHandler =
  (deps: RunnerForfeitHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(async () => {
      const parsed = runnerForfeitMessage.parse(payload);
      if (isErr(parsed)) return parsed;
      const now = deps.now();
      const opResult = await deps.forfeitRunnerUseCase.execute({
        gameId: parsed.data.gameId,
        performerId: parsed.data.performerId,
        reason: parsed.data.reason,
        now,
      });
      if (isErr(opResult)) return opResult;
      await triggerRecalculate(
        deps.recalculateScheduledStartTimeUseCase,
        now,
      );
      return opResult;
    }, runnerForfeitMessage.name, deps.errorReporter);
    respondAck(ack, result);
  };

export const createRunnerEditHandler =
  (deps: RunnerEditHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(async () => {
      const parsed = runnerEditMessage.parse(payload);
      if (isErr(parsed)) return parsed;
      const now = deps.now();
      const opResult = await deps.editRunnerResultUseCase.execute(parsed.data);
      if (isErr(opResult)) return opResult;
      // revert は closing→current 戻し、adjust は完了済みエントリの記録の差し替えで、どちらも後続予定の
      // 時刻調整が要りうるため best-effort で連鎖する。
      await triggerRecalculate(
        deps.recalculateScheduledStartTimeUseCase,
        now,
      );
      return opResult;
    }, runnerEditMessage.name, deps.errorReporter);
    respondAck(ack, result);
  };

// ── ヘルパ ────────────────────────────────────────────────────

// 操作直後の Run snapshot から RunnerOpResult を組み立てる。
// 走者が存在しない場合は NOT_FOUND (UseCase 内 NOT_FOUND と同等の防御)。
const buildRunnerOpResult = (
  runRepository: RunRepository,
  gameId: string,
  performerId: string,
  now: string,
): Result<RunnerOpResult, AppError> => {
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
        `runner 操作後に Run が見つかりません(gameId=${gameId})`,
      ),
    );
  }
  const target = run.runnerStates.find(
    (rs) => rs.performerId === performerId,
  );
  if (target === undefined) {
    return err(
      appError(
        'NOT_FOUND',
        `走者が Run に存在しません: ${performerId}`,
      ),
    );
  }
  const elapsed = ((): number => {
    if (run.anchor === undefined) return 0;
    return target.elapsedAt(run.anchor, nowResult.data, run.correctionOffset);
  })();
  return ok({
    gameId,
    performerId,
    status: target.status,
    elapsedSeconds: elapsed,
    actualStartTime: run.anchor?.actualStartTime ?? null,
  });
};
