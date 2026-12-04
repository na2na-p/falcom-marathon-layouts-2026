// Message ハンドラ (schedule 6 + runner 5 + master 2) の deps 呼出契約を spy で固定する Layer 1
// の lock-in test。各ハンドラ実行時に「呼ぶ UseCase」と「呼ばない UseCase」(集約境界の負保証)
// の両方を assertion する。各 factory には対応する個別 Deps 型を直接渡し、aggregate Deps 型は
// 持たない構造とする。
//
// 仕様メモ:
//   - schedule:goTo (target=next, commit=true) は AdvanceProgressUseCase + recalculate のみ呼ぶ
//   - runner:pauseResume は時刻基準が変わらないため recalc を走らせない
//   - LiveSchedulePublisher は MirroringLiveScheduleRepository decorator が repository.save に
//     連鎖発火する責務のため、handler の deps からは見えない (本テストのスコープ外)

import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';

import type { AdvanceFromClosingUseCase } from '@/application/advance-from-closing-use-case';
import type { EditRunnerResultUseCase } from '@/application/edit-runner-result-use-case';
import type { FinishRunnerUseCase } from '@/application/finish-runner-use-case';
import type { ForfeitRunnerUseCase } from '@/application/forfeit-runner-use-case';
import type { InsertBackupUseCase } from '@/application/insert-backup-use-case';
import type { PauseRunnerUseCase } from '@/application/pause-runner-use-case';
import type { RecalculateScheduledStartTimeUseCase } from '@/application/recalculate-scheduled-start-time-use-case';
import type { ReorderEntriesUseCase } from '@/application/reorder-entries-use-case';
import type { ResetAllRunnersUseCase } from '@/application/reset-all-runners-use-case';
import type { ResumeRunnerUseCase } from '@/application/resume-runner-use-case';
import type { ActiveRunDTO, TimerDisplayDTO } from '@/application/run-observation-contract';
import type { RunnerResultMutationOutcomeDto } from '@/application/runner-result-mutation-outcome';
import type { SkipEntryUseCase } from '@/application/skip-entry-use-case';
import type { StartOrResumeAllRunnersUseCase } from '@/application/start-or-resume-all-runners-use-case';
import type { StartRunnerUseCase } from '@/application/start-runner-use-case';
import {
  createMasterResetAllHandler,
  createMasterStartAllHandler,
} from '@/bundle/extension/handlers/master';
import {
  createRunnerEditHandler,
  createRunnerFinishHandler,
  createRunnerForfeitHandler,
  createRunnerPauseResumeHandler,
  createRunnerStartHandler,
} from '@/bundle/extension/handlers/runner';
import {
  createScheduleAdvanceFromClosingHandler,
  createScheduleInsertBackupHandler,
  createScheduleReorderHandler,
  createScheduleSkipHandler,
} from '@/bundle/extension/handlers/schedule';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import { createAckMock } from '@/bundle/extension/test-helpers';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { RunDTO } from '@/domain/run/run';
import { Run } from '@/domain/run/run';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isOk, ok } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

const NOW_ISO = '2026-06-21T13:00:00.000Z';

// ── テスト前提 (LiveSchedule / Run 最小構築) ────────────────────────
const makeRun = (
  gameId: string,
  performerId = 'p-1',
  status: 'notStarted' | 'running' | 'paused' | 'finished' | 'forfeit' = 'finished',
): Run => {
  const dto: RunDTO = {
    gameId,
    ...(status === 'notStarted'
      ? {}
      : { anchor: { actualStartTime: NOW_ISO } }),
    correctionOffsetSeconds: 0,
    runnerStates: [
      status === 'finished'
        ? {
            performerId,
            status: 'finished',
            pausedAccumulationSeconds: 0,
            finishTimeSeconds: 30,
          }
        : status === 'forfeit'
          ? {
              performerId,
              status: 'forfeit',
              pausedAccumulationSeconds: 0,
              finishTimeSeconds: 30,
              forfeitResult: { reason: 'けが' },
            }
          : status === 'paused'
            ? {
                performerId,
                status: 'paused',
                pausedAccumulationSeconds: 0,
                lastPausedAt: NOW_ISO,
              }
            : { performerId, status, pausedAccumulationSeconds: 0 },
    ],
  };
  const result = Run.reconstruct(dto);
  if (!isOk(result)) throw new Error('テスト前提崩れ: Run.reconstruct');
  return result.data;
};

const makeRunRepository = (
  initial: Run | null = makeRun('g-current'),
): RunRepository => ({
  findByGameId: () => ok(initial ?? undefined),
  save: vi.fn(() => ok(undefined)),
  remove: vi.fn(() => ok(undefined)),
  removeAll: vi.fn(() => ok(undefined)),
});

type Execute<T extends { readonly execute: (...args: readonly never[]) => unknown }> =
  (...args: Parameters<T['execute']>) => Promise<Awaited<ReturnType<T['execute']>>>;

const mockExecuteUseCase = <T extends { readonly execute: (...args: readonly never[]) => unknown }>(
  result: Awaited<ReturnType<T['execute']>>,
): {
  readonly useCase: { readonly execute: Mock<Execute<T>> };
  readonly execute: Mock<Execute<T>>;
} => {
  const execute = vi.fn<Execute<T>>(() => Promise.resolve(result));
  return { useCase: { execute }, execute };
};

const mockRecalc = (): ReturnType<typeof mockExecuteUseCase<RecalculateScheduledStartTimeUseCase>> =>
  mockExecuteUseCase<RecalculateScheduledStartTimeUseCase>(ok({ warnings: [] }));
const runnerOutcome = (status: 'finished' | 'forfeit' | 'running'): Result<RunnerResultMutationOutcomeDto, AppError> =>
  ok({ gameId: 'g-current', performerId: 'p-1', status, confirmed: status === 'finished',
    finishSeconds: status === 'running' ? null : 30, raceClosed: false });

// master 系で要る Replicant 2 つ(activeRun + timerDisplay)を 1 行で組む。
// deps 呼出契約 test の関心は「Use Case と recalc を呼ぶか」に閉じるため、Replicant の値は
// 何でも良い (handler 内の即時射影は副作用として走るが結果検証は別 test 群が担う)。
const makeActiveRunReplicant = (
  gameId = 'g-current',
): ReplicantValueStore<ActiveRunDTO> => ({
  value: {
    run: {
      gameId,
      anchor: { actualStartTime: NOW_ISO },
      correctionOffsetSeconds: 0,
      runnerStates: [
        { performerId: 'p-1', status: 'running', pausedAccumulationSeconds: 0 },
      ],
    },
  },
});

const makeTimerDisplayReplicant = (): ReplicantValueStore<TimerDisplayDTO> => ({
  value: undefined,
});

// master:startAll/resetAll の timerDisplay 即時射影で active=current/closing 判定の源泉となる
// LiveSchedule Replicant。本契約 test の関心は handler の deps 呼出に閉じるため、active 不在
// (entries 空)で十分(closing 維持挙動の検証は timer-display-projector.test.ts 側)。
const makeLiveScheduleReplicant = (): ReplicantValueStore<LiveScheduleDTO> => ({
  value: { entries: [] },
});

// ── schedule 系 ────────────────────────────────────────────────

describe('schedule handlers の deps 呼出契約 (Layer 1 lock-in)', () => {

  it('schedule:advanceFromClosing は advanceFromClosing + recalc のみ呼ぶ', async () => {
    const useCase = mockExecuteUseCase<AdvanceFromClosingUseCase>(ok(undefined));
    const r = mockRecalc();
    const handler = createScheduleAdvanceFromClosingHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      advanceFromClosingUseCase: useCase.useCase,
      recalculateScheduledStartTimeUseCase: r.useCase,
      now: () => NOW_ISO,
    });
    const ack = createAckMock();
    await handler({ gameId: 'g-current' }, ack.ack);
    expect(useCase.execute).toHaveBeenCalledTimes(1);
    expect(r.execute).toHaveBeenCalledTimes(1);
  });

  it('schedule:insertBackup は insertBackup + recalc のみ呼ぶ', async () => {
    const useCase = mockExecuteUseCase<InsertBackupUseCase>(ok(undefined));
    const r = mockRecalc();
    const handler = createScheduleInsertBackupHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      insertBackupUseCase: useCase.useCase,
      recalculateScheduledStartTimeUseCase: r.useCase,
      now: () => NOW_ISO,
    });
    const ack = createAckMock();
    await handler({ gameId: 'g-current', position: 0 }, ack.ack);
    expect(useCase.execute).toHaveBeenCalledTimes(1);
    expect(r.execute).toHaveBeenCalledTimes(1);
  });

  it('schedule:skip は skipEntry + recalc のみ呼ぶ', async () => {
    const useCase = mockExecuteUseCase<SkipEntryUseCase>(ok(undefined));
    const r = mockRecalc();
    const handler = createScheduleSkipHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      skipEntryUseCase: useCase.useCase,
      recalculateScheduledStartTimeUseCase: r.useCase,
      now: () => NOW_ISO,
    });
    const ack = createAckMock();
    await handler({ gameId: 'g-current' }, ack.ack);
    expect(useCase.execute).toHaveBeenCalledTimes(1);
    expect(r.execute).toHaveBeenCalledTimes(1);
  });

  it('schedule:reorder は reorderEntries + recalc のみ呼ぶ', async () => {
    const useCase = mockExecuteUseCase<ReorderEntriesUseCase>(ok(undefined));
    const r = mockRecalc();
    const handler = createScheduleReorderHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      reorderEntriesUseCase: useCase.useCase,
      recalculateScheduledStartTimeUseCase: r.useCase,
      now: () => NOW_ISO,
    });
    const ack = createAckMock();
    await handler({ orderedGameIds: ['g-current', 'g-next'] }, ack.ack);
    expect(useCase.execute).toHaveBeenCalledTimes(1);
    expect(r.execute).toHaveBeenCalledTimes(1);
  });
});

// ── runner 系 ──────────────────────────────────────────────────

describe('runner handlers の deps 呼出契約 (Layer 1 lock-in)', () => {
  it('runner:start は startRunner + recalc のみ呼ぶ', async () => {
    const useCase = mockExecuteUseCase<StartRunnerUseCase>(ok(undefined));
    const r = mockRecalc();
    const handler = createRunnerStartHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      startRunnerUseCase: useCase.useCase,
      recalculateScheduledStartTimeUseCase: r.useCase,
      runRepository: makeRunRepository(makeRun('g-current', 'p-1', 'running')),
      now: () => NOW_ISO,
    });
    const ack = createAckMock();
    await handler({ gameId: 'g-current', performerId: 'p-1' }, ack.ack);
    expect(useCase.execute).toHaveBeenCalledTimes(1);
    expect(r.execute).toHaveBeenCalledTimes(1);
  });

  it('runner:pauseResume (action=pause) は pauseRunner のみ呼ぶ (resume は呼ばない)', async () => {
    const pause = mockExecuteUseCase<PauseRunnerUseCase>(ok(undefined));
    const resume = mockExecuteUseCase<ResumeRunnerUseCase>(ok(undefined));
    const handler = createRunnerPauseResumeHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      pauseRunnerUseCase: pause.useCase,
      resumeRunnerUseCase: resume.useCase,
      runRepository: makeRunRepository(makeRun('g-current', 'p-1', 'paused')),
      now: () => NOW_ISO,
    });
    const ack = createAckMock();
    await handler(
      { gameId: 'g-current', performerId: 'p-1', action: 'pause' },
      ack.ack,
    );
    expect(pause.execute).toHaveBeenCalledTimes(1);
    expect(resume.execute).not.toHaveBeenCalled();
  });

  it('runner:pauseResume (action=resume) は resumeRunner のみ呼ぶ (pause は呼ばない)', async () => {
    const pause = mockExecuteUseCase<PauseRunnerUseCase>(ok(undefined));
    const resume = mockExecuteUseCase<ResumeRunnerUseCase>(ok(undefined));
    const handler = createRunnerPauseResumeHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      pauseRunnerUseCase: pause.useCase,
      resumeRunnerUseCase: resume.useCase,
      runRepository: makeRunRepository(makeRun('g-current', 'p-1', 'running')),
      now: () => NOW_ISO,
    });
    const ack = createAckMock();
    await handler(
      { gameId: 'g-current', performerId: 'p-1', action: 'resume' },
      ack.ack,
    );
    expect(resume.execute).toHaveBeenCalledTimes(1);
    expect(pause.execute).not.toHaveBeenCalled();
  });

  it('runner:finish は finishRunner + recalc のみ呼ぶ', async () => {
    const useCase = mockExecuteUseCase<FinishRunnerUseCase>(runnerOutcome('finished'));
    const r = mockRecalc();
    const handler = createRunnerFinishHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      finishRunnerUseCase: useCase.useCase,
      recalculateScheduledStartTimeUseCase: r.useCase,
      runRepository: makeRunRepository(),
      now: () => NOW_ISO,
    });
    const ack = createAckMock();
    await handler({ gameId: 'g-current', performerId: 'p-1' }, ack.ack);
    expect(useCase.execute).toHaveBeenCalledTimes(1);
    expect(r.execute).toHaveBeenCalledTimes(1);
  });

  it('runner:forfeit は forfeitRunner + recalc のみ呼ぶ', async () => {
    const useCase = mockExecuteUseCase<ForfeitRunnerUseCase>(runnerOutcome('forfeit'));
    const r = mockRecalc();
    const handler = createRunnerForfeitHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      forfeitRunnerUseCase: useCase.useCase,
      recalculateScheduledStartTimeUseCase: r.useCase,
      runRepository: makeRunRepository(
        makeRun('g-current', 'p-1', 'forfeit'),
      ),
      now: () => NOW_ISO,
    });
    const ack = createAckMock();
    await handler(
      { gameId: 'g-current', performerId: 'p-1', reason: 'けが' },
      ack.ack,
    );
    expect(useCase.execute).toHaveBeenCalledTimes(1);
    expect(r.execute).toHaveBeenCalledTimes(1);
  });

  it('runner:edit (action=adjust) は editRunnerResult + recalc のみ呼ぶ', async () => {
    const useCase = mockExecuteUseCase<EditRunnerResultUseCase>(runnerOutcome('running'));
    const r = mockRecalc();
    const handler = createRunnerEditHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      editRunnerResultUseCase: useCase.useCase,
      recalculateScheduledStartTimeUseCase: r.useCase,
      runRepository: makeRunRepository(),
      now: () => NOW_ISO,
    });
    const ack = createAckMock();
    await handler(
      {
        gameId: 'g-current',
        performerId: 'p-1',
        action: 'adjust',
        finishTimeSeconds: 90,
      },
      ack.ack,
    );
    expect(useCase.execute).toHaveBeenCalledTimes(1);
    expect(r.execute).toHaveBeenCalledTimes(1);
  });

  it('runner:edit (action=revert) も editRunnerResult + recalc のみ呼ぶ', async () => {
    const useCase = mockExecuteUseCase<EditRunnerResultUseCase>(runnerOutcome('running'));
    const r = mockRecalc();
    const handler = createRunnerEditHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      editRunnerResultUseCase: useCase.useCase,
      recalculateScheduledStartTimeUseCase: r.useCase,
      runRepository: makeRunRepository(
        makeRun('g-current', 'p-1', 'running'),
      ),
      now: () => NOW_ISO,
    });
    const ack = createAckMock();
    await handler(
      { gameId: 'g-current', performerId: 'p-1', action: 'revert' },
      ack.ack,
    );
    expect(useCase.execute).toHaveBeenCalledTimes(1);
    expect(r.execute).toHaveBeenCalledTimes(1);
  });
});

// ── master 系 ──────────────────────────────────────────────────

describe('master handlers の deps 呼出契約 (Layer 1 lock-in)', () => {
  it('master:startAll は startAllRunners + recalc のみ呼ぶ', async () => {
    const useCase = mockExecuteUseCase<StartOrResumeAllRunnersUseCase>(ok(undefined));
    const r = mockRecalc();
    const handler = createMasterStartAllHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      startAllRunnersUseCase: useCase.useCase,
      recalculateScheduledStartTimeUseCase: r.useCase,
      runRepository: makeRunRepository(makeRun('g-current', 'p-1', 'running')),
      activeRunReplicant: makeActiveRunReplicant('g-current'),
      liveScheduleReplicant: makeLiveScheduleReplicant(),
      timerDisplayReplicant: makeTimerDisplayReplicant(),
      now: () => NOW_ISO,
    });
    const ack = createAckMock();
    await handler({ gameId: 'g-current' }, ack.ack);
    expect(useCase.execute).toHaveBeenCalledTimes(1);
    expect(r.execute).toHaveBeenCalledTimes(1);
  });

  it('master:resetAll は resetAllRunners + recalc のみ呼ぶ', async () => {
    const useCase = mockExecuteUseCase<ResetAllRunnersUseCase>(ok(undefined));
    const r = mockRecalc();
    const handler = createMasterResetAllHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      resetAllRunnersUseCase: useCase.useCase,
      recalculateScheduledStartTimeUseCase: r.useCase,
      runRepository: makeRunRepository(makeRun('g-current', 'p-1', 'notStarted')),
      activeRunReplicant: makeActiveRunReplicant('g-current'),
      liveScheduleReplicant: makeLiveScheduleReplicant(),
      timerDisplayReplicant: makeTimerDisplayReplicant(),
      now: () => NOW_ISO,
    });
    const ack = createAckMock();
    await handler({ gameId: 'g-current' }, ack.ack);
    expect(useCase.execute).toHaveBeenCalledTimes(1);
    expect(r.execute).toHaveBeenCalledTimes(1);
  });
});

// ── master の atomic batch (即時 timerDisplay 射影) ─────────────
//
// 「ack を返す前に timerDisplay Replicant を最新化する」 という UI ちらつき防止のための
// 不変条件を Layer 1 で固定する。1s tick の周期 projector を待たずに handler 自身が
// 即時射影することで、dashboard 側で「ack 受信 (inFlight=false)」 と
// 「timerDisplay 反映 (canStartAll=false 等)」 が同 tick で並ぶ。
// 検証は「ack 呼出のその瞬間の timerDisplay 値」を捕まえる spy 経由で行う
// (handler 後の Replicant 値だけでは ack 後射影でも通ってしまうため不十分)。
describe('master handlers の atomic batch (ack 前に timerDisplay 即時射影)', () => {
  // ack 呼出時点の timerDisplay 値を捕まえる spy ack を組み立てる test 共通ヘルパ。
  // captured.current は ack 呼出までは undefined (Replicant に書込前) ・ack 時点で射影済 (string) になる。
  const observeTimerDisplayAtAck = (
    replicant: ReplicantValueStore<TimerDisplayDTO>,
  ): {
    readonly ack: (err?: unknown, response?: unknown) => void;
    readonly captured: MutableRef<TimerDisplayDTO | undefined>;
  } => {
    const captured: MutableRef<TimerDisplayDTO | undefined> = {
      current: undefined,
    };
    const ack = (): void => {
      // eslint-disable-next-line functional/immutable-data -- test 内一時記録 (ack 呼出時点の Replicant 値を退避)
      captured.current = replicant.value;
    };
    return { ack, captured };
  };

  it('master:startAll は ack を返す前に timerDisplay Replicant を最新化する (running を 1s tick 待たずに反映)', async () => {
    const useCase = mockExecuteUseCase<StartOrResumeAllRunnersUseCase>(ok(undefined));
    const r = mockRecalc();
    const timerDisplayReplicant = makeTimerDisplayReplicant();
    const activeRunReplicant = makeActiveRunReplicant('g-current');
    const handler = createMasterStartAllHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      startAllRunnersUseCase: useCase.useCase,
      recalculateScheduledStartTimeUseCase: r.useCase,
      runRepository: makeRunRepository(makeRun('g-current', 'p-1', 'running')),
      activeRunReplicant,
      liveScheduleReplicant: makeLiveScheduleReplicant(),
      timerDisplayReplicant,
      now: () => NOW_ISO,
    });
    const observer = observeTimerDisplayAtAck(timerDisplayReplicant);
    await handler({ gameId: 'g-current' }, observer.ack);
    expect(observer.captured.current).toBeDefined();
    expect(observer.captured.current?.gameId).toBe('g-current');
    expect(observer.captured.current?.status).toBe('running');
  });

  it('master:resetAll は ack を返す前に timerDisplay Replicant を notStarted/0 で最新化する', async () => {
    const useCase = mockExecuteUseCase<ResetAllRunnersUseCase>(ok(undefined));
    const r = mockRecalc();
    const timerDisplayReplicant = makeTimerDisplayReplicant();
    // reset 後の活性 Run 状態を notStarted で仕込む (UseCase は mock だが射影は activeRun を直接読むため)。
    const activeRunReplicant: ReplicantValueStore<ActiveRunDTO> = {
      value: {
        run: {
          gameId: 'g-current',
          correctionOffsetSeconds: 0,
          runnerStates: [
            {
              performerId: 'p-1',
              status: 'notStarted',
              pausedAccumulationSeconds: 0,
            },
          ],
        },
      },
    };
    const handler = createMasterResetAllHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      resetAllRunnersUseCase: useCase.useCase,
      recalculateScheduledStartTimeUseCase: r.useCase,
      runRepository: makeRunRepository(makeRun('g-current', 'p-1', 'notStarted')),
      activeRunReplicant,
      liveScheduleReplicant: makeLiveScheduleReplicant(),
      timerDisplayReplicant,
      now: () => NOW_ISO,
    });
    const observer = observeTimerDisplayAtAck(timerDisplayReplicant);
    await handler({ gameId: 'g-current' }, observer.ack);
    expect(observer.captured.current).toBeDefined();
    expect(observer.captured.current?.status).toBe('notStarted');
    expect(observer.captured.current?.elapsedSeconds).toBe(0);
  });
});
