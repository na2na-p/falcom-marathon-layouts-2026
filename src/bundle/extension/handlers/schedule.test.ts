
import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';

import { AdvanceFromClosingUseCase } from '@/application/advance-from-closing-use-case';
import { AdvanceProgressUseCase } from '@/application/advance-progress-use-case';
import { InsertBackupUseCase } from '@/application/insert-backup-use-case';
import { MoveToGameUseCase } from '@/application/move-to-game-use-case';
import { OverridePrepTimeUseCase } from '@/application/override-prep-time-use-case';
import { OverrideScheduledTimeUseCase } from '@/application/override-scheduled-time-use-case';
import { PreviewScheduleGoToUseCase } from '@/application/preview-schedule-go-to-use-case';
import type { RecalculateScheduledStartTimeUseCase } from '@/application/recalculate-scheduled-start-time-use-case';
import { ReorderEntriesUseCase } from '@/application/reorder-entries-use-case';
import { ReturnBackupUseCase } from '@/application/return-backup-use-case';
import { RewindScheduleUseCase } from '@/application/rewind-schedule-use-case';
import type { ActiveRunDTO, TimerDisplayDTO } from '@/application/run-observation-contract';
import { SkipEntryUseCase } from '@/application/skip-entry-use-case';
import {
  createScheduleGoToHandler,
  createScheduleInsertBackupHandler,
  createScheduleOverridePlanHandler,
  createScheduleReorderHandler,
  createScheduleReturnBackupHandler,
  createScheduleSkipHandler,
} from '@/bundle/extension/handlers/schedule';
import { triggerProjectTimerDisplay } from '@/bundle/extension/project-timer-display-after-mutation';
import {
  createAckMock,
  lastAckResponse,
  readAckResult,
} from '@/bundle/extension/test-helpers';
import { Game } from '@/domain/game/game';
import { GameCatalog } from '@/domain/game/game-catalog';
import type {
  LiveScheduleDTO,
} from '@/domain/progress/live-schedule';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import { Run } from '@/domain/run/run';
import { appError } from '@/domain/shared/app-error';
import { err, isErr, isOk, ok } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER, type ErrorReporter } from '@/infrastructure/error-reporting/error-reporter';
import { LiveScheduleReplicantRepository } from '@/infrastructure/replicant/live-schedule-replicant-repository';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';
import { RunReplicantRepository } from '@/infrastructure/replicant/run-replicant-repository';

type CreateLiveScheduleParams =
  Parameters<typeof LiveSchedule.create>[0];

// ── helper ────────────────────────────────────────────────

const finishedEntryForRewind = (): { readonly gameId: string; readonly status: 'finished'; readonly actualStartTime: string; readonly finalElapsedSeconds: number } => ({ gameId: 'g-first', status: 'finished', actualStartTime: '2026-06-21T10:00:00+09:00', finalElapsedSeconds: 30 });

const NOW_ISO = '2026-06-21T13:00:00.000Z';

const makeSchedule = (params: CreateLiveScheduleParams): LiveSchedule => {
  const result = LiveSchedule.create(params);
  if (!isOk(result)) throw new Error('テスト前提崩れ: LiveSchedule.create');
  return result.data;
};

const makeLiveScheduleRepo = (
  schedule: LiveSchedule,
): LiveScheduleRepository => ({
  load: () => ok(schedule),
  save: vi.fn(() => ok(undefined)),
});

const mockRecalculate = (): {
  readonly useCase: Pick<RecalculateScheduledStartTimeUseCase, 'execute'>;
  readonly execute: ReturnType<typeof vi.fn>;
} => {
  const execute = vi.fn(() => Promise.resolve(ok({ warnings: [] })));
  return {
    useCase: { execute },
    execute,
  };
};

type Observed<T extends { readonly execute: (...args: readonly never[]) => unknown }> = {
  readonly useCase: T;
  readonly execute: Mock<T['execute']>;
};
type BaseDeps = {
  readonly advance: Observed<AdvanceProgressUseCase>;
  readonly advanceFromClosing: Observed<AdvanceFromClosingUseCase>;
  readonly moveTo: Observed<MoveToGameUseCase>;
  readonly insertBackup: Observed<InsertBackupUseCase>;
  readonly skip: Observed<SkipEntryUseCase>;
  readonly reorder: Observed<ReorderEntriesUseCase>;
  readonly override: Observed<OverrideScheduledTimeUseCase>;
  readonly overridePrep: Observed<OverridePrepTimeUseCase>;
  readonly recalc: ReturnType<typeof mockRecalculate>;
  readonly repo: LiveScheduleRepository;
  readonly runs: RunRepository;
};
const baseDeps = (schedule: LiveSchedule): BaseDeps => {
  const repo = makeLiveScheduleRepo(schedule);
  const catalog = GameCatalog.create([]);
  if (!isOk(catalog)) throw new Error('テスト前提崩れ: GameCatalog.create');
  const gameCatalogRepository: GameCatalogRepository = {
    load: () => ok(catalog.data),
    save: () => ok(undefined),
  };
  const runRepository: RunRepository = {
    findByGameId: () => ok(undefined),
    save: () => ok(undefined),
    remove: () => ok(undefined),
    removeAll: vi.fn(() => ok(undefined)),
  };
  const deps = { liveScheduleRepository: repo, gameCatalogRepository, runRepository };
  const advance = new AdvanceProgressUseCase(deps);
  const advanceFromClosing = new AdvanceFromClosingUseCase(deps);
  const moveTo = new MoveToGameUseCase(deps);
  const insertBackup = new InsertBackupUseCase(deps);
  const skip = new SkipEntryUseCase(deps);
  const reorder = new ReorderEntriesUseCase(deps);
  const override = new OverrideScheduledTimeUseCase(deps);
  const overridePrep = new OverridePrepTimeUseCase(deps);
  return {
    advance: { useCase: advance, execute: vi.spyOn(advance, 'execute').mockResolvedValue(ok(undefined)) },
    advanceFromClosing: { useCase: advanceFromClosing, execute: vi.spyOn(advanceFromClosing, 'execute').mockResolvedValue(ok(undefined)) },
    moveTo: { useCase: moveTo, execute: vi.spyOn(moveTo, 'execute').mockResolvedValue(ok(undefined)) },
    insertBackup: { useCase: insertBackup, execute: vi.spyOn(insertBackup, 'execute').mockResolvedValue(ok(undefined)) },
    skip: { useCase: skip, execute: vi.spyOn(skip, 'execute').mockResolvedValue(ok(undefined)) },
    reorder: { useCase: reorder, execute: vi.spyOn(reorder, 'execute').mockResolvedValue(ok(undefined)) },
    override: { useCase: override, execute: vi.spyOn(override, 'execute').mockResolvedValue(ok(undefined)) },
    overridePrep: { useCase: overridePrep, execute: vi.spyOn(overridePrep, 'execute').mockResolvedValue(ok(undefined)) },
    recalc: mockRecalculate(),
    repo,
    runs: runRepository,
  };
};

type ScheduleHandlerDeps = {
  readonly errorReporter: ErrorReporter;
  readonly advanceProgressUseCase: AdvanceProgressUseCase;
  readonly advanceFromClosingUseCase: AdvanceFromClosingUseCase;
  readonly moveToGameUseCase: MoveToGameUseCase;
  readonly insertBackupUseCase: InsertBackupUseCase;
  readonly skipEntryUseCase: SkipEntryUseCase;
  readonly reorderEntriesUseCase: ReorderEntriesUseCase;
  readonly overrideScheduledTimeUseCase: OverrideScheduledTimeUseCase;
  readonly overridePrepTimeUseCase: OverridePrepTimeUseCase;
  readonly recalculateScheduledStartTimeUseCase: Pick<RecalculateScheduledStartTimeUseCase, 'execute'>;
  readonly liveScheduleRepository: LiveScheduleRepository;
  readonly now: () => string;
  readonly runRepository: RunRepository;
  readonly previewScheduleGoToUseCase: PreviewScheduleGoToUseCase;
  readonly rewindScheduleUseCase: RewindScheduleUseCase;
  readonly projectTimerDisplay: (now: string) => void;
};
const wireScheduleHandlerDeps = (
  d: {
    readonly advance: { readonly useCase: AdvanceProgressUseCase };
    readonly advanceFromClosing: { readonly useCase: AdvanceFromClosingUseCase };
    readonly moveTo: { readonly useCase: MoveToGameUseCase };
    readonly insertBackup: { readonly useCase: InsertBackupUseCase };
    readonly skip: { readonly useCase: SkipEntryUseCase };
    readonly reorder: { readonly useCase: ReorderEntriesUseCase };
    readonly override: { readonly useCase: OverrideScheduledTimeUseCase };
    readonly overridePrep: { readonly useCase: OverridePrepTimeUseCase };
    readonly recalc: { readonly useCase: Pick<RecalculateScheduledStartTimeUseCase, 'execute'> };
    readonly repo: LiveScheduleRepository;
    readonly runs: RunRepository;
  },
): ScheduleHandlerDeps => ({
  errorReporter: NOOP_ERROR_REPORTER,
  advanceProgressUseCase: d.advance.useCase,
  advanceFromClosingUseCase: d.advanceFromClosing.useCase,
  moveToGameUseCase: d.moveTo.useCase,
  insertBackupUseCase: d.insertBackup.useCase,
  skipEntryUseCase: d.skip.useCase,
  reorderEntriesUseCase: d.reorder.useCase,
  overrideScheduledTimeUseCase: d.override.useCase,
  overridePrepTimeUseCase: d.overridePrep.useCase,
  recalculateScheduledStartTimeUseCase: d.recalc.useCase,
  liveScheduleRepository: d.repo,
  runRepository: d.runs,
  previewScheduleGoToUseCase: new PreviewScheduleGoToUseCase(d.repo),
  rewindScheduleUseCase: new RewindScheduleUseCase({
    liveScheduleRepository: d.repo, runRepository: d.runs,
    gameCatalogRepository: { load: () => GameCatalog.create([]), save: () => ok(undefined) },
  }),
  projectTimerDisplay: () => undefined,
  now: (): string => NOW_ISO,
});

// ── テスト ────────────────────────────────────────────────

describe('createScheduleGoToHandler', () => {
  const schedule = makeSchedule({
    entries: [
      { gameId: 'g-current', status: 'current' },
      { gameId: 'g-next', status: 'scheduled' },
    ],
  });

  it('完走済みの走を破棄して新しい走とタイマー表示を作る', async () => {
    const d = baseDeps(schedule);
    const game = Game.create({ id: 'g-first', title: 'ゲーム', estimateSeconds: 600, defaultPrepSeconds: 60, performers: [{ id: 'p-1', displayName: '走者', role: 'runner' }] });
    if (!isOk(game)) throw new Error('テスト前提崩れ');
    const catalog = GameCatalog.create([game.data]);
    if (!isOk(catalog)) throw new Error('テスト前提崩れ');
    const catalogRepo: GameCatalogRepository = { load: () => ok(catalog.data), save: vi.fn(() => ok(undefined)) };
    const live: ReplicantValueStore<LiveScheduleDTO> = { value: { entries: [finishedEntryForRewind()] } };
    const active: ReplicantValueStore<ActiveRunDTO> = { value: { run: {
      gameId: 'g-first', anchor: { actualStartTime: NOW_ISO }, correctionOffsetSeconds: 12,
      runnerStates: [{
        performerId: 'p-1', status: 'finished', pausedAccumulationSeconds: 0, finishTimeSeconds: 30,
      }],
    } } };
    const display: ReplicantValueStore<TimerDisplayDTO> = {
      value: { gameId: 'g-first', status: 'finished', elapsedSeconds: 30 },
    };
    const repo = new LiveScheduleReplicantRepository(live, NOOP_ERROR_REPORTER);
    const runs = new RunReplicantRepository(active, NOOP_ERROR_REPORTER);
    const save = vi.spyOn(repo, 'save');
    const removeAll = vi.spyOn(runs, 'removeAll');
    const handler = createScheduleGoToHandler({
      ...wireScheduleHandlerDeps(d), liveScheduleRepository: repo,
      rewindScheduleUseCase: new RewindScheduleUseCase({
        liveScheduleRepository: repo, runRepository: runs, gameCatalogRepository: catalogRepo,
      }),
      projectTimerDisplay: (now) => { triggerProjectTimerDisplay(active, live, runs, display, now); },
    });
    const { ack, spy } = createAckMock();
    await handler({ target: 'first', commit: true }, ack);
    expect(lastAckResponse(spy)).toMatchObject({ success: true, data: { committed: true, currentGameId: 'g-first' } });
    expect(save).toHaveBeenCalledOnce();
    expect(removeAll).toHaveBeenCalledOnce();
    expect(d.recalc.execute).toHaveBeenCalledWith({ now: NOW_ISO });
    expect(active.value?.run).toMatchObject({ gameId: 'g-first', correctionOffsetSeconds: 0, runnerStates: [{ status: 'notStarted' }] });
    expect(active.value?.run?.anchor).toBeUndefined();
    expect(display.value).toEqual({ gameId: 'g-first', status: 'notStarted', elapsedSeconds: 0 });
    expect(live.value?.entries[0]).not.toHaveProperty('finalElapsedSeconds');
  });

  it.each(['running', 'paused'] as const)('計測状態が %s のとき先頭への確定を拒否する', async (status) => {
    const d = baseDeps(schedule);
    const run = Run.reconstruct({
      gameId: 'g-current',
      anchor: { actualStartTime: NOW_ISO },
      correctionOffsetSeconds: 0,
      runnerStates: [{ performerId: 'p-1', status, pausedAccumulationSeconds: 0, ...(status === 'paused' ? { lastPausedAt: NOW_ISO } : {}) }],
    });
    if (!isOk(run)) throw new Error('テスト前提崩れ: Run.reconstruct');
    vi.spyOn(d.runs, 'findByGameId').mockReturnValue(ok(run.data));
    const projectTimerDisplay = vi.fn();
    const handler = createScheduleGoToHandler({ ...wireScheduleHandlerDeps(d), projectTimerDisplay });
    const { ack, spy } = createAckMock();
    await handler({ target: 'first', commit: true }, ack);
    expect(lastAckResponse(spy)).toMatchObject({ success: false, error: { code: 'CONFLICT' } });
    expect(d.runs.removeAll).not.toHaveBeenCalled();
    expect(d.repo.save).not.toHaveBeenCalled();
    expect(d.recalc.execute).not.toHaveBeenCalled();
    expect(projectTimerDisplay).not.toHaveBeenCalled();
  });

  it('target=next, commit=true で AdvanceProgressUseCase を呼び committed=true + currentGameId を返す', async () => {
    const d = baseDeps(schedule);
    const handler = createScheduleGoToHandler(wireScheduleHandlerDeps(d));
    const { ack, spy } = createAckMock();

    await handler({ target: 'next', commit: true }, ack);

    expect(d.advance.execute).toHaveBeenCalledTimes(1);
    expect(d.moveTo.execute).not.toHaveBeenCalled();
    const result = readAckResult(spy);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) throw new Error('unreachable');
    expect(result.data).toMatchObject({
      committed: true,
      currentGameId: 'g-current',
    });
  });

  it('target={gameId}, commit=true で MoveToGameUseCase を呼ぶ', async () => {
    const d = baseDeps(schedule);
    const handler = createScheduleGoToHandler(wireScheduleHandlerDeps(d));
    const { ack } = createAckMock();
    await handler({ target: { gameId: 'g-next' }, commit: true }, ack);
    expect(d.moveTo.execute).toHaveBeenCalledWith({ gameId: 'g-next' });
    expect(d.moveTo.execute).toHaveBeenCalledTimes(1);
  });

  it('target=first のプレビューは先頭から再開した結果を返し保存しない', async () => {
    const d = baseDeps(makeSchedule({ entries: [finishedEntryForRewind(), { gameId: 'g-next', status: 'scheduled' }] }));
    const handler = createScheduleGoToHandler(wireScheduleHandlerDeps(d));
    const { ack, spy } = createAckMock();
    await handler({ target: 'first', commit: false }, ack);
    expect(lastAckResponse(spy)).toMatchObject({ success: true, data: { committed: false, currentGameId: 'g-first' } });
    expect(d.repo.save).not.toHaveBeenCalled();
    expect(d.runs.removeAll).not.toHaveBeenCalled();
    expect(d.recalc.execute).not.toHaveBeenCalled();
  });

  it('commit=false(プレビュー)では更新UseCase を呼ばず committed=false で結果を返す', async () => {
    const d = baseDeps(schedule);
    const handler = createScheduleGoToHandler(wireScheduleHandlerDeps(d));
    const { ack, spy } = createAckMock();

    await handler({ target: 'next', commit: false }, ack);

    expect(d.advance.execute).not.toHaveBeenCalled();
    expect(d.moveTo.execute).not.toHaveBeenCalled();
    expect(d.recalc.execute).not.toHaveBeenCalled();
    expect(d.repo.save).not.toHaveBeenCalled();
    const result = readAckResult(spy);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) throw new Error('unreachable');
    expect(result.data).toMatchObject({ committed: false });
  });

  it('成功時に再計算を連鎖実行する', async () => {
    const d = baseDeps(schedule);
    const handler = createScheduleGoToHandler(wireScheduleHandlerDeps(d));
    const { ack } = createAckMock();
    await handler({ target: 'next', commit: true }, ack);
    expect(d.recalc.execute).toHaveBeenCalledTimes(1);
    expect(d.recalc.execute).toHaveBeenCalledWith({ now: NOW_ISO });
  });
});

describe('createScheduleInsertBackupHandler', () => {
  const schedule = makeSchedule({ entries: [] });

  it('バックアップ差込み成功時の ack に対象 ID と再計算・公開フラグを返す', async () => {
    const d = baseDeps(schedule);
    const handler = createScheduleInsertBackupHandler(wireScheduleHandlerDeps(d));
    const { ack, spy } = createAckMock();

    await handler({ gameId: 'g-1', position: 0 }, ack);

    expect(d.insertBackup.execute).toHaveBeenCalledWith({ gameId: 'g-1', position: 0 });
    const result = readAckResult(spy);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) throw new Error('unreachable');
    expect(result.data).toEqual({
      affectedGameId: 'g-1',
      recalculated: true,
      mirrored: true,
    });
  });

  it('UseCase 失敗(NOT_FOUND)は ack で透過する', async () => {
    const d = baseDeps(schedule);
    d.insertBackup.execute.mockResolvedValue(err(appError('NOT_FOUND', 'gameId 不在')));
    const handler = createScheduleInsertBackupHandler(wireScheduleHandlerDeps(d));
    const { ack, spy } = createAckMock();
    await handler({ gameId: 'g-x', position: 0 }, ack);
    const result = readAckResult(spy);
    expect(isErr(result)).toBe(true);
    if (!isErr(result)) throw new Error('unreachable');
    expect(result.error.code).toBe('NOT_FOUND');
  });
});

describe('createScheduleReturnBackupHandler', () => {
  const schedule = makeSchedule({ entries: [
    { gameId: 'g-current', status: 'current' },
    { gameId: 'g-backup', status: 'scheduled', isBackup: true },
  ] });

  it('返却を保存し再計算して成功 ack を返す', async () => {
    const save = vi.fn((saved: LiveSchedule) => ok(saved.toSnapshot()));
    const repo: LiveScheduleRepository = { load: () => ok(schedule), save: (saved) => { save(saved); return ok(undefined); } };
    const recalc = mockRecalculate();
    const handler = createScheduleReturnBackupHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      returnBackupUseCase: new ReturnBackupUseCase({ liveScheduleRepository: repo }),
      recalculateScheduledStartTimeUseCase: recalc.useCase,
      now: () => NOW_ISO,
    });
    const { ack, spy } = createAckMock();
    await handler({ gameId: 'g-backup' }, ack);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0].toSnapshot().entries.map((entry) => entry.gameId)).toEqual(['g-current']);
    expect(recalc.execute).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(null, ok({ affectedGameId: 'g-backup', recalculated: true, mirrored: true }));
  });

  it.each([{ gameId: '' }, { gameId: 'missing' }])('不正な入力や返却不可では保存と再計算を行わずエラー ack を返す', async (payload) => {
    const repo = makeLiveScheduleRepo(schedule);
    const recalc = mockRecalculate();
    const handler = createScheduleReturnBackupHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      returnBackupUseCase: new ReturnBackupUseCase({ liveScheduleRepository: repo }),
      recalculateScheduledStartTimeUseCase: recalc.useCase,
      now: () => NOW_ISO,
    });
    const { ack, spy } = createAckMock();
    await handler(payload, ack);
    expect(repo.save).not.toHaveBeenCalled();
    expect(recalc.execute).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalledWith(null, expect.objectContaining({ success: false }));
  });
});

describe('createScheduleSkipHandler', () => {
  const schedule = makeSchedule({ entries: [] });

  it('undo 未指定は skip アクションで UseCase を呼ぶ', async () => {
    const d = baseDeps(schedule);
    const handler = createScheduleSkipHandler(wireScheduleHandlerDeps(d));
    const { ack } = createAckMock();
    await handler({ gameId: 'g-1' }, ack);
    expect(d.skip.execute).toHaveBeenCalledWith({ gameId: 'g-1', action: 'skip' });
  });

  it('undo=true で unskip アクションを呼ぶ', async () => {
    const d = baseDeps(schedule);
    const handler = createScheduleSkipHandler(wireScheduleHandlerDeps(d));
    const { ack } = createAckMock();
    await handler({ gameId: 'g-1', undo: true }, ack);
    expect(d.skip.execute).toHaveBeenCalledWith({ gameId: 'g-1', action: 'unskip' });
  });
});

describe('createScheduleReorderHandler', () => {
  const schedule = makeSchedule({ entries: [] });

  it('orderedGameIds を UseCase に渡し affectedGameId=null の Mutation 結果を返す', async () => {
    const d = baseDeps(schedule);
    const handler = createScheduleReorderHandler(wireScheduleHandlerDeps(d));
    const { ack, spy } = createAckMock();
    await handler({ orderedGameIds: ['g-2', 'g-1'] }, ack);
    expect(d.reorder.execute).toHaveBeenCalledWith({
      newOrder: ['g-2', 'g-1'],
    });
    const result = readAckResult(spy);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) throw new Error('unreachable');
    expect(result.data).toMatchObject({ affectedGameId: null });
  });
});

describe('createScheduleOverridePlanHandler', () => {
  const schedule = makeSchedule({ entries: [] });

  it('scheduledStartTime を渡したとき OverrideScheduledTimeUseCase を呼ぶ', async () => {
    const d = baseDeps(schedule);
    const handler = createScheduleOverridePlanHandler(wireScheduleHandlerDeps(d));
    const { ack } = createAckMock();
    await handler(
      { gameId: 'g-1', scheduledStartTime: '2026-06-21T15:00:00.000Z' },
      ack,
    );
    expect(d.override.execute).toHaveBeenCalledWith({
      gameId: 'g-1',
      scheduledStartTime: '2026-06-21T15:00:00.000Z',
    });
  });

  it('scheduledStartTime/prepTimeSeconds 両方未指定は VALIDATION で UseCase を呼ばない', async () => {
    const d = baseDeps(schedule);
    const handler = createScheduleOverridePlanHandler(wireScheduleHandlerDeps(d));
    const { ack, spy } = createAckMock();
    await handler({ gameId: 'g-1' }, ack);
    expect(d.override.execute).not.toHaveBeenCalled();
    const result = readAckResult(spy);
    expect(isErr(result)).toBe(true);
    if (!isErr(result)) throw new Error('unreachable');
    expect(result.error.code).toBe('VALIDATION');
  });

  it('prepTimeSeconds を渡したとき OverridePrepTimeUseCase を呼ぶ', async () => {
    const d = baseDeps(schedule);
    const handler = createScheduleOverridePlanHandler(wireScheduleHandlerDeps(d));
    const { ack } = createAckMock();
    await handler({ gameId: 'g-1', prepTimeSeconds: 30 }, ack);
    expect(d.overridePrep.execute).toHaveBeenCalledWith({
      gameId: 'g-1',
      prepTimeSeconds: 30,
    });
    // 開始予定時刻側は呼ばれない(関心の分離)。
    expect(d.override.execute).not.toHaveBeenCalled();
  });

  it('scheduledStartTime と prepTimeSeconds 両方指定で両 UseCase を順次呼ぶ', async () => {
    const d = baseDeps(schedule);
    const handler = createScheduleOverridePlanHandler(wireScheduleHandlerDeps(d));
    const { ack } = createAckMock();
    await handler(
      {
        gameId: 'g-1',
        scheduledStartTime: '2026-06-21T15:00:00.000Z',
        prepTimeSeconds: 30,
      },
      ack,
    );
    expect(d.override.execute).toHaveBeenCalledTimes(1);
    expect(d.overridePrep.execute).toHaveBeenCalledTimes(1);
    expect(d.recalc.execute).toHaveBeenCalledTimes(1);
    expect(d.override.execute).toHaveBeenCalledWith({
      gameId: 'g-1',
      scheduledStartTime: '2026-06-21T15:00:00.000Z',
    });
    expect(d.overridePrep.execute).toHaveBeenCalledWith({
      gameId: 'g-1',
      prepTimeSeconds: 30,
    });
  });

  it('scheduledStartTime: null は解除としてキー省略で OverrideScheduledTimeUseCase を呼び再計算を 1 回行う', async () => {
    const d = baseDeps(schedule);
    const handler = createScheduleOverridePlanHandler(wireScheduleHandlerDeps(d));
    const { ack, spy } = createAckMock();
    await handler({ gameId: 'g-1', scheduledStartTime: null }, ack);
    // 解除はキー省略(undefined)で UseCase の解除委譲へ倒す契約のため、余分キー不在まで固定する。
    expect(d.override.execute).toHaveBeenCalledTimes(1);
    expect(d.override.execute.mock.calls[0]?.[0]).toStrictEqual({
      gameId: 'g-1',
    });
    expect(d.overridePrep.execute).not.toHaveBeenCalled();
    expect(d.recalc.execute).toHaveBeenCalledTimes(1);
    const result = readAckResult(spy);
    expect(isOk(result)).toBe(true);
  });

  it('prepTimeSeconds: null は解除としてキー省略で OverridePrepTimeUseCase を呼び再計算を 1 回行う', async () => {
    const d = baseDeps(schedule);
    const handler = createScheduleOverridePlanHandler(wireScheduleHandlerDeps(d));
    const { ack, spy } = createAckMock();
    await handler({ gameId: 'g-1', prepTimeSeconds: null }, ack);
    expect(d.overridePrep.execute).toHaveBeenCalledTimes(1);
    expect(d.overridePrep.execute.mock.calls[0]?.[0]).toStrictEqual({
      gameId: 'g-1',
    });
    expect(d.override.execute).not.toHaveBeenCalled();
    expect(d.recalc.execute).toHaveBeenCalledTimes(1);
    const result = readAckResult(spy);
    expect(isOk(result)).toBe(true);
  });

  it('null と値の混在(時刻は解除・準備時間は設定)で双方の UseCase を対応する入力で呼ぶ', async () => {
    const d = baseDeps(schedule);
    const handler = createScheduleOverridePlanHandler(wireScheduleHandlerDeps(d));
    const { ack } = createAckMock();
    await handler(
      { gameId: 'g-1', scheduledStartTime: null, prepTimeSeconds: 30 },
      ack,
    );
    expect(d.override.execute.mock.calls[0]?.[0]).toStrictEqual({
      gameId: 'g-1',
    });
    expect(d.overridePrep.execute).toHaveBeenCalledWith({
      gameId: 'g-1',
      prepTimeSeconds: 30,
    });
    expect(d.recalc.execute).toHaveBeenCalledTimes(1);
  });

  it('OverrideScheduledTimeUseCase 失敗時は OverridePrepTimeUseCase を呼ばない', async () => {
    const d = baseDeps(schedule);
    d.override.execute.mockResolvedValue(err(appError('NOT_FOUND', 'gameId 不在')));
    const handler = createScheduleOverridePlanHandler(wireScheduleHandlerDeps(d));
    const { ack, spy } = createAckMock();
    await handler(
      {
        gameId: 'g-x',
        scheduledStartTime: '2026-06-21T15:00:00.000Z',
        prepTimeSeconds: 30,
      },
      ack,
    );
    expect(d.overridePrep.execute).not.toHaveBeenCalled();
    const result = readAckResult(spy);
    expect(isErr(result)).toBe(true);
    if (!isErr(result)) throw new Error('unreachable');
    expect(result.error.code).toBe('NOT_FOUND');
  });
});
