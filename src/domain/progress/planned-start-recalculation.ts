import type { Game } from '@/domain/game/game';
import type { GameId } from '@/domain/game/game-id';
import type { ProgressEntry } from '@/domain/progress/progress-entry';
import type { Run } from '@/domain/run/run';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';
import { createScheduledStartTime } from '@/domain/time/scheduled-start-time';
import type { WallClockTime } from '@/domain/time/wall-clock-time';
import { toEpochMs } from '@/domain/time/wall-clock-time';

export type RunLookup = (gameId: GameId) => Run | undefined;
export type GameLookup = (gameId: GameId) => Game | undefined;

type RecalculatedPlannedEntries = {
  readonly entries: readonly ProgressEntry[];
  readonly warnings: readonly string[];
};

type PlannedStartCalculationState = {
  readonly entries: readonly ProgressEntry[];
  readonly warnings: readonly string[];
  readonly prevCompletionMs: number | undefined;
  readonly previousFinishedMs: number | undefined;
};

const msToIso = (ms: number): string =>
  new Date(Math.floor(ms / 1000) * 1000).toISOString();

const effectivePrepSeconds = (entry: ProgressEntry): number | undefined =>
  entry.plan.effectivePrepTime;

const warnMissingEst = (gameId: string): string =>
  `ゲーム ${gameId} の EST が取得できない`;
const warnMissingCompletionData = (gameId: string): string =>
  `完了エントリ ${gameId} の実完了時刻が取得できない(completedAt 不在)`;
const warnMissingPrep = (gameId: string): string =>
  `エントリ ${gameId} の準備時間が未設定`;

const computeFinishedCompletionMsFromEntry = (
  entry: ProgressEntry,
): number | undefined => {
  if (entry.completedAt === undefined) return undefined;
  return toEpochMs(entry.completedAt);
};

const processCancelled = (acc: PlannedStartCalculationState, entry: ProgressEntry): PlannedStartCalculationState => ({
  ...acc,
  entries: [...acc.entries, entry],
});

const processOverride = (
  acc: PlannedStartCalculationState,
  entry: ProgressEntry,
  overrideIso: string,
  gameLookup: GameLookup,
): PlannedStartCalculationState => {
  const overrideMs = toEpochMs(overrideIso);
  const game = gameLookup(entry.gameId);
  if (game === undefined) {
    return {
      ...acc,
      entries: [...acc.entries, entry],
      warnings: [...acc.warnings, warnMissingEst(entry.gameId)],
      prevCompletionMs: undefined,
    };
  }
  return {
    ...acc,
    entries: [...acc.entries, entry],
    warnings: acc.warnings,
    prevCompletionMs: overrideMs + game.estimate * 1000,
  };
};

const processFinished = (acc: PlannedStartCalculationState, entry: ProgressEntry): PlannedStartCalculationState => {
  const completionMs = computeFinishedCompletionMsFromEntry(entry);
  return {
    ...acc,
    entries: [...acc.entries, entry],
    warnings: completionMs === undefined
      ? [...acc.warnings, warnMissingCompletionData(entry.gameId)]
      : acc.warnings,
    prevCompletionMs: completionMs,
    previousFinishedMs: completionMs,
  };
};

const processCurrent = (
  acc: PlannedStartCalculationState,
  entry: ProgressEntry,
  runLookup: RunLookup,
  gameLookup: GameLookup,
  nowMs: number,
): PlannedStartCalculationState => {
  const run = runLookup(entry.gameId);
  if (run?.anchor === undefined) {
    const game = gameLookup(entry.gameId);
    if (game === undefined) {
      return {
        ...acc,
        entries: [...acc.entries, entry],
        warnings: [...acc.warnings, warnMissingEst(entry.gameId)],
        prevCompletionMs: undefined,
      };
    }
    const override = entry.overrideScheduledTime;
    const ownStart = entry.plan.effectiveStartTime;
    const prep = effectivePrepSeconds(entry);
    const previousFinishedMs = acc.previousFinishedMs;
    const needsPrep = override === undefined && previousFinishedMs !== undefined;
    const expectedStartMs = override !== undefined
      ? toEpochMs(override)
      : previousFinishedMs !== undefined
        ? previousFinishedMs + (prep ?? 0) * 1000
        : ownStart === undefined ? undefined : toEpochMs(ownStart);
    return {
      ...acc,
      entries: [...acc.entries, entry],
      warnings: needsPrep && prep === undefined
        ? [...acc.warnings, warnMissingPrep(entry.gameId)]
        : acc.warnings,
      prevCompletionMs: expectedStartMs === undefined
        ? undefined
        : Math.max(expectedStartMs, nowMs) + game.estimate * 1000,
    };
  }
  const game = gameLookup(entry.gameId);
  if (game === undefined) {
    return {
      ...acc,
      entries: [...acc.entries, entry],
      warnings: [...acc.warnings, warnMissingEst(entry.gameId)],
    };
  }
  const anchorMs = toEpochMs(run.anchor.actualStartTime);
  const expectedMs = anchorMs + game.estimate * 1000;
  const effectiveMs = Math.max(expectedMs, nowMs);
  return {
    ...acc,
    entries: [...acc.entries, entry],
    warnings: acc.warnings,
    prevCompletionMs: effectiveMs,
  };
};

const processScheduled = (
  acc: PlannedStartCalculationState,
  entry: ProgressEntry,
  gameLookup: GameLookup,
): Result<PlannedStartCalculationState, AppError> => {
  const game = gameLookup(entry.gameId);
  if (game === undefined) {
    return ok({
      ...acc,
      entries: [...acc.entries, entry],
      warnings: [...acc.warnings, warnMissingEst(entry.gameId)],
      prevCompletionMs: undefined,
    });
  }
  if (acc.prevCompletionMs === undefined) {
    const ownStartIso = entry.plan.effectiveStartTime;
    if (ownStartIso === undefined) {
      return ok({
        ...acc,
        entries: [...acc.entries, entry],
        warnings: acc.warnings,
        prevCompletionMs: undefined,
      });
    }
    return ok({
      ...acc,
      entries: [...acc.entries, entry],
      warnings: acc.warnings,
      prevCompletionMs: toEpochMs(ownStartIso) + game.estimate * 1000,
    });
  }
  const ownPrep = effectivePrepSeconds(entry);
  const seedAndWarn: {
    readonly seedMs: number;
    readonly nextWarnings: readonly string[];
  } =
    ownPrep === undefined
      ? {
          seedMs: acc.prevCompletionMs,
          nextWarnings: [...acc.warnings, warnMissingPrep(entry.gameId)],
        }
      : {
          seedMs: acc.prevCompletionMs + ownPrep * 1000,
          nextWarnings: acc.warnings,
        };
  const startTime = createScheduledStartTime(msToIso(seedAndWarn.seedMs));
  if (isErr(startTime)) return startTime;
  const updatedEntry = entry.withScheduledStartTime(startTime.data);
  return ok({
    ...acc,
    entries: [...acc.entries, updatedEntry],
    warnings: seedAndWarn.nextWarnings,
    prevCompletionMs: seedAndWarn.seedMs + game.estimate * 1000,
  });
};

const processEntry = (
  acc: PlannedStartCalculationState,
  entry: ProgressEntry,
  runLookup: RunLookup,
  gameLookup: GameLookup,
  nowMs: number,
): Result<PlannedStartCalculationState, AppError> => {
  if (entry.status === 'cancelled') return ok(processCancelled(acc, entry));
  if (entry.status === 'finished' || entry.status === 'closing') {
    return ok(processFinished(acc, entry));
  }
  if (entry.status === 'current') {
    return ok(processCurrent(acc, entry, runLookup, gameLookup, nowMs));
  }
  if (entry.overrideScheduledTime !== undefined) {
    return ok(processOverride(acc, entry, entry.overrideScheduledTime, gameLookup));
  }
  return processScheduled(acc, entry, gameLookup);
};

export const recalculatePlannedEntries = (
  entries: readonly ProgressEntry[],
  runLookup: RunLookup,
  gameLookup: GameLookup,
  now: WallClockTime,
): Result<RecalculatedPlannedEntries, AppError> => {
  const nowMs = toEpochMs(now);
  const initial: PlannedStartCalculationState = {
    entries: [],
    warnings: [],
    prevCompletionMs: undefined,
    previousFinishedMs: undefined,
  };
  const reduced = entries.reduce<Result<PlannedStartCalculationState, AppError>>(
    (acc, entry) => isErr(acc) ? acc
      : processEntry(acc.data, entry, runLookup, gameLookup, nowMs),
    ok(initial),
  );
  if (isErr(reduced)) return reduced;
  return ok({ entries: reduced.data.entries, warnings: reduced.data.warnings });
};
