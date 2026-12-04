import { createGameId } from '@/domain/game/game-id';
import type { GameLookup, RunLookup } from '@/domain/progress/planned-start-recalculation';
import { recalculatePlannedEntries } from '@/domain/progress/planned-start-recalculation';
import type {
  CreateProgressEntryParams,
  ProgressEntryDTO,
} from '@/domain/progress/progress-entry';
import { ProgressEntry } from '@/domain/progress/progress-entry';
import { ProgressEntryList } from '@/domain/progress/progress-entry-list';
import { isCurrentOrClosing } from '@/domain/progress/progress-status';
import { ScheduledGamePlan } from '@/domain/progress/scheduled-game-plan';
import type { CompletionResult } from '@/domain/run/completion-result';
import type { AppError } from '@/domain/shared/app-error';
import { appError, appErrorWithHint } from '@/domain/shared/app-error';
import { findDuplicates } from '@/domain/shared/find-duplicates';
import type { Result } from '@/domain/shared/result';
import { err, isErr, isOk, ok } from '@/domain/shared/result';
import { createPrepTime } from '@/domain/time/prep-time';
import { createScheduledStartTime } from '@/domain/time/scheduled-start-time';
import type { WallClockTime } from '@/domain/time/wall-clock-time';

const notFoundEntry = (gameId: string): AppError =>
  appError('NOT_FOUND', `指定された進行エントリが存在しません: ${gameId}`);

const measuringConflict = (internalMessage: string): AppError =>
  appErrorWithHint(
    'CONFLICT',
    internalMessage,
    '走者が計測中のため進行を変更できません。該当走者の完走またはリタイアを確定するか、タイマーをリセットしてから操作してください。',
  );

export type LiveScheduleDTO = {
  readonly entries: readonly ProgressEntryDTO[];
};

type ImportedGamePlan = {
  readonly gameId: string;
  readonly scheduledStartTime?: string;
  readonly prepTimeSeconds: number;
};

type CreateLiveScheduleParams = {
  readonly entries: readonly CreateProgressEntryParams[];
};

const buildEntries = (
  params: readonly CreateProgressEntryParams[],
): Result<readonly ProgressEntry[], readonly string[]> => {
  const results = params.map((param) => ProgressEntry.create(param));
  const messages = results.flatMap((r) => (isErr(r) ? [r.error.message] : []));
  if (messages.length > 0) return err(messages);
  return ok(results.flatMap((r) => (isOk(r) ? [r.data] : [])));
};

export class LiveSchedule {
  private constructor(private readonly progressEntries: ProgressEntryList) {}

  // 全件予定の初期計画は時刻再計算にも使うため、生成時に先頭を現在へ昇格させない。
  static create(
    params: CreateLiveScheduleParams,
  ): Result<LiveSchedule, AppError> {
    const entriesResult = buildEntries(params.entries);

    const voMessages = isErr(entriesResult) ? [...entriesResult.error] : [];
    const duplicates = findDuplicates(params.entries.map((param) => param.gameId));
    const uniqueMessages =
      duplicates.length > 0
        ? [`進行エントリの GameId が重複しています: ${duplicates.join(', ')}`]
        : [];
    const currentCount = params.entries.filter(
      (param) => param.status === 'current',
    ).length;
    const currentMessages =
      currentCount > 1 ? ['現在(current)の進行エントリは高々1件です'] : [];

    const messages = [...voMessages, ...uniqueMessages, ...currentMessages];
    if (messages.length > 0) {
      return err(appError('VALIDATION', messages.join(' / ')));
    }

    if (!isOk(entriesResult)) {
      return err(
        appError('INTERNAL', 'LiveSchedule の不変条件判定が不整合です'),
      );
    }

    if (entriesResult.data.filter((entry) => isCurrentOrClosing(entry.status)).length > 1) {
      return err(appError(
        'INVARIANT',
        '進行中(current/closing)が同時に複数件存在します(配信枠の単一占有不変条件違反)',
      ));
    }
    return ok(new LiveSchedule(ProgressEntryList.fromEntries(entriesResult.data)));
  }

  static reconstruct(dto: LiveScheduleDTO): Result<LiveSchedule, AppError> {
    const created = LiveSchedule.create({ entries: dto.entries });
    if (isErr(created)) return created;

    const activeCount = dto.entries.filter((entry) =>
      isCurrentOrClosing(entry.status),
    ).length;
    const scheduledCount = dto.entries.filter(
      (entry) => entry.status === 'scheduled',
    ).length;
    if (activeCount === 0 && scheduledCount > 0) {
      return err(
        appError(
          'INVARIANT',
          'entries が存在するのに進行中(current/closing)が 0 件です(ensureCurrent で先頭 scheduled を昇格してください)',
        ),
      );
    }

    return created;
  }

  ensureCurrent(): Result<LiveSchedule, AppError> {
    if (this.progressEntries.current() !== undefined) return ok(this);
    if (this.progressEntries.closing() !== undefined) return ok(this);

    const next = this.progressEntries.firstScheduled();
    if (next === undefined) return ok(this);

    const promoted = next.transitionTo('current');
    if (isErr(promoted)) return promoted;

    return ok(new LiveSchedule(this.progressEntries.replace(promoted.data)));
  }

  rewind(measuring = false): Result<LiveSchedule, AppError> {
    if (measuring) return err(measuringConflict('計測中のため最初に戻せません'));
    const entries = this.progressEntries.rewind();
    if (entries.firstScheduled() === undefined) {
      return err(appError('VALIDATION', '再開できるゲームがありません'));
    }
    return new LiveSchedule(entries).ensureCurrent();
  }

  advanceToNext(measuring: boolean): Result<LiveSchedule, AppError> {
    const current = this.progressEntries.current();
    if (current !== undefined && measuring) {
      return err(
        measuringConflict(
          '現在のゲームが計測中のため前進できません(停止/リセットしてください)',
        ),
      );
    }

    return this.changeActiveGame(this.progressEntries.firstScheduled());
  }

  private changeActiveGame(next: ProgressEntry | undefined): Result<LiveSchedule, AppError> {
    const active = this.progressEntries.current() ?? this.progressEntries.closing();
    const release = (): Result<ProgressEntryList, AppError> => {
      if (active === undefined) return ok(this.progressEntries);
      const released = active.transitionTo(active.status === 'closing' ? 'finished' : 'scheduled');
      if (isErr(released)) return released;
      return ok(this.progressEntries.replace(released.data));
    };
    const released = release();
    if (isErr(released)) return released;
    const entries = released.data;
    if (next === undefined) return new LiveSchedule(entries).ensureCurrent();
    const promoted = next.transitionTo('current');
    if (isErr(promoted)) return promoted;
    return ok(new LiveSchedule(entries.replace(promoted.data)));
  }

  moveTo(gameId: string, measuring: boolean): Result<LiveSchedule, AppError> {
    const targetResult = this.resolveTarget(gameId);
    if (isErr(targetResult)) return targetResult;
    const target = targetResult.data;

    if (target.status === 'current') {
      return ok(this);
    }

    if (target.status === 'closing') {
      return err(
        appError(
          'CONFLICT',
          `枠継続中のゲームには移動できません(次へ進めるか、枠継続を取り消してください): ${gameId}`,
        ),
      );
    }

    const current = this.progressEntries.current();
    if (current !== undefined && measuring) {
      return err(
        measuringConflict(
          '現在のゲームが計測中のため移動できません(停止/リセットしてください)',
        ),
      );
    }

    return this.changeActiveGame(target);
  }

  markClosing(
    gameId: string,
    completion: CompletionResult,
  ): Result<LiveSchedule, AppError> {
    const targetResult = this.resolveTarget(gameId);
    if (isErr(targetResult)) return targetResult;

    const closingEntry = targetResult.data.transitionTo('closing', completion);
    if (isErr(closingEntry)) return closingEntry;

    return ok(
      new LiveSchedule(this.progressEntries.replace(closingEntry.data)),
    );
  }

  replaceCompletion(
    gameId: string,
    completion: CompletionResult,
  ): Result<LiveSchedule, AppError> {
    const target = this.resolveTarget(gameId);
    if (isErr(target)) return target;
    const replaced = target.data.replaceCompletion(completion);
    if (isErr(replaced)) return replaced;
    return ok(new LiveSchedule(this.progressEntries.replace(replaced.data)));
  }

  advanceFromClosing(gameId: string): Result<LiveSchedule, AppError> {
    const targetResult = this.resolveTarget(gameId);
    if (isErr(targetResult)) return targetResult;
    const target = targetResult.data;

    if (target.status !== 'closing') {
      return err(
        appError(
          'VALIDATION',
          `枠継続(closing)状態の進行エントリのみ advance できます: ${gameId}`,
        ),
      );
    }

    return this.changeActiveGame(this.progressEntries.firstScheduled());
  }

  revertFromClosing(gameId: string): Result<LiveSchedule, AppError> {
    const targetResult = this.resolveTarget(gameId);
    if (isErr(targetResult)) return targetResult;
    const target = targetResult.data;

    if (target.status !== 'closing') {
      return err(
        appError(
          'VALIDATION',
          `枠継続(closing)状態の進行エントリのみ取消できます: ${gameId}`,
        ),
      );
    }

    const current = this.progressEntries.current();
    if (current !== undefined && current.gameId !== target.gameId) {
      return err(
        appError(
          'CONFLICT',
          `現在のゲームが存在するため枠継続を取消できません(現在を前進/中止してください): ${gameId}`,
        ),
      );
    }

    const reverted = target.transitionTo('current');
    if (isErr(reverted)) return reverted;

    return ok(new LiveSchedule(this.progressEntries.replace(reverted.data)));
  }

  private resolveTarget(gameId: string): Result<ProgressEntry, AppError> {
    const gameIdResult = createGameId(gameId);
    if (isErr(gameIdResult)) return gameIdResult;
    const target = this.progressEntries.findByGameId(gameIdResult.data);
    if (target === undefined) return err(notFoundEntry(gameId));
    return ok(target);
  }

  insertBackup(
    gameId: string,
    atPosition: number,
    prepTimeSeconds: number,
  ): Result<LiveSchedule, AppError> {
    const entryResult = ProgressEntry.create({
      gameId,
      status: 'scheduled',
      prepTimeSeconds,
      isBackup: true,
    });
    if (isErr(entryResult)) return entryResult;

    const insertResult = this.progressEntries.insertAt(
      entryResult.data,
      atPosition,
    );
    if (isErr(insertResult)) return insertResult;

    return new LiveSchedule(insertResult.data).ensureCurrent();
  }

  returnBackup(gameId: string): Result<LiveSchedule, AppError> {
    const targetResult = this.resolveTarget(gameId);
    if (isErr(targetResult)) return targetResult;
    const target = targetResult.data;
    if (!target.isBackup || target.status !== 'scheduled') {
      return err(appError('VALIDATION', `予定状態のバックアップのみプールへ戻せます: ${gameId}`));
    }
    return new LiveSchedule(this.progressEntries.remove(target.gameId)).ensureCurrent();
  }

  skip(gameId: string): Result<LiveSchedule, AppError> {
    const targetResult = this.resolveTarget(gameId);
    if (isErr(targetResult)) return targetResult;

    const cancelled = targetResult.data.transitionTo('cancelled');
    if (isErr(cancelled)) return cancelled;

    return new LiveSchedule(this.progressEntries.replace(cancelled.data)).ensureCurrent();
  }

  unskip(gameId: string): Result<LiveSchedule, AppError> {
    const targetResult = this.resolveTarget(gameId);
    if (isErr(targetResult)) return targetResult;

    const target = targetResult.data;
    if (target.status !== 'cancelled') {
      return err(
        appError(
          'VALIDATION',
          `中止(cancelled)状態の進行エントリのみ取消できます: ${gameId}`,
        ),
      );
    }

    const restored = target.transitionTo('scheduled');
    if (isErr(restored)) return restored;

    return new LiveSchedule(this.progressEntries.replace(restored.data)).ensureCurrent();
  }

  reorder(orderedGameIds: readonly string[]): Result<LiveSchedule, AppError> {
    const reordered = this.progressEntries.reorder(orderedGameIds);
    if (isErr(reordered)) return reordered;

    return ok(new LiveSchedule(reordered.data));
  }

  overridePrepTime(
    gameId: string,
    seconds: number,
  ): Result<LiveSchedule, AppError> {
    const targetResult = this.resolveTarget(gameId);
    if (isErr(targetResult)) return targetResult;

    const prepResult = createPrepTime(seconds);
    if (isErr(prepResult)) return prepResult;

    return ok(
      new LiveSchedule(
        this.progressEntries.replace(
          targetResult.data.withOverridePrepTime(prepResult.data),
        ),
      ),
    );
  }

  clearOverridePrepTime(gameId: string): Result<LiveSchedule, AppError> {
    const targetResult = this.resolveTarget(gameId);
    if (isErr(targetResult)) return targetResult;

    if (targetResult.data.overridePrepTime === undefined) {
      return ok(this);
    }

    return ok(
      new LiveSchedule(
        this.progressEntries.replace(
          targetResult.data.withClearedOverridePrepTime(),
        ),
      ),
    );
  }

  overrideScheduledTime(
    gameId: string,
    iso: string,
  ): Result<LiveSchedule, AppError> {
    const targetResult = this.resolveTarget(gameId);
    if (isErr(targetResult)) return targetResult;

    const timeResult = createScheduledStartTime(iso);
    if (isErr(timeResult)) return timeResult;

    return ok(
      new LiveSchedule(
        this.progressEntries.replace(
          targetResult.data.withOverrideScheduledTime(timeResult.data),
        ),
      ),
    );
  }

  clearOverride(gameId: string): Result<LiveSchedule, AppError> {
    const targetResult = this.resolveTarget(gameId);
    if (isErr(targetResult)) return targetResult;

    if (targetResult.data.overrideScheduledTime === undefined) {
      return ok(this);
    }

    return ok(
      new LiveSchedule(
        this.progressEntries.replace(
          targetResult.data.withClearedOverrideScheduledTime(),
        ),
      ),
    );
  }

  recalculatePlannedStarts(
    runLookup: RunLookup,
    gameLookup: GameLookup,
    now: WallClockTime,
  ): Result<{ readonly schedule: LiveSchedule; readonly warnings: readonly string[] }, AppError> {
    const recalculated = recalculatePlannedEntries(this.progressEntries.toArray(), runLookup, gameLookup, now);
    if (isErr(recalculated)) return recalculated;
    return ok({
      schedule: new LiveSchedule(ProgressEntryList.fromEntries(recalculated.data.entries)),
      warnings: recalculated.data.warnings,
    });
  }

  refreshImportedPlans(
    plans: readonly ImportedGamePlan[],
  ): Result<LiveSchedule, AppError> {
    const duplicates = findDuplicates(plans.map((plan) => plan.gameId));
    if (duplicates.length > 0) {
      return err(appError('VALIDATION', `進行エントリの GameId が重複しています: ${duplicates.join(', ')}`));
    }
    const results = plans.map((plan) => {
      const existing = this.progressEntries.toArray().find((entry) => entry.gameId === plan.gameId);
      if (existing !== undefined && (existing.status !== 'scheduled' || existing.isBackup)) return ok(existing);
      if (existing === undefined) return ProgressEntry.create({ ...plan, status: 'scheduled' });
      const imported = ScheduledGamePlan.create(plan);
      if (isErr(imported)) return err(appError('VALIDATION', imported.error.join(' / ')));
      return ok(existing.withPlan(existing.plan.refreshDefaults(imported.data)));
    });
    const failure = results.find(isErr);
    if (failure !== undefined) return failure;
    const refreshed = results.flatMap((result) => isOk(result) ? [result.data] : []);
    const entries = this.progressEntries.toArray().map((entry) =>
      refreshed.find((replacement) => replacement.gameId === entry.gameId) ?? entry,
    );
    const appended = refreshed.filter((entry) =>
      !entries.some((existing) => existing.gameId === entry.gameId),
    );
    return new LiveSchedule(ProgressEntryList.fromEntries([...entries, ...appended])).ensureCurrent();
  }

  toSnapshot(): LiveScheduleDTO {
    return { entries: this.progressEntries.toSnapshot() };
  }
}
