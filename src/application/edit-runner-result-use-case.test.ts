import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';

import { EditRunnerResultUseCase } from '@/application/edit-runner-result-use-case';
import type { GameId } from '@/domain/game/game-id';
import { createGameId } from '@/domain/game/game-id';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import { Run } from '@/domain/run/run';
import { appError } from '@/domain/shared/app-error';
import { err, isErr, isOk, ok } from '@/domain/shared/result';
import { createWallClockTime } from '@/domain/time/wall-clock-time';

const NOW = '2026-06-21T13:00:00.000Z';

const finishedSoloRun = (): Run => {
  const r = Run.reconstruct({
    gameId: 'g-1',
    anchor: { actualStartTime: NOW },
    correctionOffsetSeconds: 0,
    runnerStates: [
      {
        performerId: 'p-1',
        status: 'finished',
        pausedAccumulationSeconds: 0,
        finishTimeSeconds: 100,
      },
    ],
  });
  if (!isOk(r)) throw new Error('test prep');
  return r.data;
};

const finishedParallelRun = (): Run => {
  const r = Run.reconstruct({
    gameId: 'g-1',
    anchor: { actualStartTime: NOW },
    correctionOffsetSeconds: 0,
    runnerStates: [
      {
        performerId: 'p-1',
        status: 'finished',
        pausedAccumulationSeconds: 0,
        finishTimeSeconds: 100,
      },
      { performerId: 'p-2', status: 'running', pausedAccumulationSeconds: 0 },
    ],
  });
  if (!isOk(r)) throw new Error('test prep');
  return r.data;
};

const closingSchedule = (): LiveSchedule => {
  // current → markClosing で closing 状態を作る (LiveSchedule.create で closing 直接構築は不変条件
  // (closing は completionResult 付き) のため難しいので、正規経路で markClosing する)。
  const base = LiveSchedule.create({
    entries: [
      { gameId: 'g-1', status: 'current' },
      { gameId: 'g-next', status: 'scheduled' },
    ],
  });
  if (!isOk(base)) throw new Error('test prep');
  // markClosing は CompletionResult VO を要求するため、finishedSoloRun の toCompletionResult を使う。
  const run = finishedSoloRun();
  const wcResult = createWallClockTime(NOW);
  if (!isOk(wcResult)) throw new Error('test prep wallclock');
  const completion = run.toCompletionResult(wcResult.data);
  const gameIdResult = ((): GameId => {
    const r = createGameId('g-1');
    if (!isOk(r)) throw new Error('test prep gameId');
    return r.data;
  })();
  const closing = base.data.markClosing(gameIdResult, completion);
  if (!isOk(closing)) throw new Error('test prep markClosing');
  return closing.data;
};

const currentSchedule = (): LiveSchedule => {
  const r = LiveSchedule.create({
    entries: [
      { gameId: 'g-1', status: 'current' },
      { gameId: 'g-next', status: 'scheduled' },
    ],
  });
  if (!isOk(r)) throw new Error('test prep');
  return r.data;
};

const mockRepos = (
  run: Run | undefined,
  schedule: LiveSchedule = currentSchedule(),
): {
  readonly runRepo: RunRepository;
  readonly liveScheduleRepository: LiveScheduleRepository;
  readonly runSave: Mock<RunRepository['save']>;
  readonly scheduleSave: Mock<LiveScheduleRepository['save']>;
} => {
  const runSave = vi.fn<RunRepository['save']>(() => ok(undefined));
  const scheduleSave = vi.fn<LiveScheduleRepository['save']>(() => ok(undefined));
  const runRepo: RunRepository = {
    findByGameId: () => ok(run),
    save: runSave,
    remove: () => ok(undefined),
    removeAll: () => ok(undefined),
  };
  const liveScheduleRepository: LiveScheduleRepository = {
    load: () => ok(schedule),
    save: scheduleSave,
  };
  return { runRepo, liveScheduleRepository, runSave, scheduleSave };
};

describe('EditRunnerResultUseCase / action=adjust', () => {
  it('他の走者が計測中なら Run のみ訂正する', async () => {
    const { runRepo, liveScheduleRepository, runSave, scheduleSave } = mockRepos(
      finishedParallelRun(),
    );
    const useCase = new EditRunnerResultUseCase({
      runRepository: runRepo,
      liveScheduleRepository,
    });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-1',
      action: 'adjust',
      finishTimeSeconds: 90,
    });
    expect(isOk(result)).toBe(true);
    expect(runSave).toHaveBeenCalledTimes(1);
    expect(scheduleSave).not.toHaveBeenCalled();
  });

  it.each(['closing', 'finished'] as const)(
    '%s の記録を訂正し完了時刻を維持する',
    async (status) => {
      const closing = closingSchedule();
      const advanced = closing.advanceFromClosing('g-1');
      if (!isOk(advanced)) throw new Error('test prep');
      const schedule = status === 'closing' ? closing : advanced.data;
      const { runRepo, liveScheduleRepository, scheduleSave } = mockRepos(finishedSoloRun(), schedule);
      const useCase = new EditRunnerResultUseCase({ runRepository: runRepo, liveScheduleRepository });
      const result = await useCase.execute({
        gameId: 'g-1',
        performerId: 'p-1',
        action: 'adjust',
        finishTimeSeconds: 90,
      });
      expect(isOk(result)).toBe(true);
      expect(scheduleSave).toHaveBeenCalledOnce();
      const saved = scheduleSave.mock.calls[0]?.[0];
      expect(saved?.toSnapshot().entries[0]).toMatchObject({
        status,
        completedAt: NOW,
        finalElapsedSeconds: 90,
        runnerResults: [{ performerId: 'p-1', finishTimeSeconds: 90 }],
      });
    },
  );

  it('存在しない走者の訂正は保存しない', async () => {
    const { runRepo, liveScheduleRepository, runSave, scheduleSave } = mockRepos(finishedSoloRun(), closingSchedule());
    const result = await new EditRunnerResultUseCase({ runRepository: runRepo, liveScheduleRepository }).execute({
      gameId: 'g-1', performerId: 'unknown', action: 'adjust', finishTimeSeconds: 90,
    });
    expect(isErr(result)).toBe(true);
    expect(runSave).not.toHaveBeenCalled();
    expect(scheduleSave).not.toHaveBeenCalled();
  });

  it('予定保存の失敗は Run 保存後にエラーとして返す', async () => {
    const { runRepo, liveScheduleRepository, runSave, scheduleSave } = mockRepos(
      finishedSoloRun(), closingSchedule(),
    );
    scheduleSave.mockReturnValueOnce(err(appError('INTERNAL', 'save failed')));
    const useCase = new EditRunnerResultUseCase({ runRepository: runRepo, liveScheduleRepository });
    const input = {
      gameId: 'g-1',
      performerId: 'p-1',
      action: 'adjust',
      finishTimeSeconds: 90,
    } as const;
    expect(isErr(await useCase.execute(input))).toBe(true);
    expect(runSave).toHaveBeenCalledOnce();
    expect(scheduleSave).toHaveBeenCalledOnce();
  });

  it('finishTimeSeconds 不正は Duration VALIDATION', async () => {
    const { runRepo, liveScheduleRepository } = mockRepos(finishedSoloRun());
    const useCase = new EditRunnerResultUseCase({
      runRepository: runRepo,
      liveScheduleRepository,
    });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-1',
      action: 'adjust',
      finishTimeSeconds: -1,
    });
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
  });
});

describe('EditRunnerResultUseCase / action=revert', () => {
  it('部分完走の取消では schedule.save は呼ばれない (取消前から allRunnersTerminated=false)', async () => {
    const { runRepo, liveScheduleRepository, runSave, scheduleSave } = mockRepos(
      finishedParallelRun(),
    );
    const useCase = new EditRunnerResultUseCase({
      runRepository: runRepo,
      liveScheduleRepository,
    });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-1',
      action: 'revert',
    });
    expect(isOk(result)).toBe(true);
    expect(runSave).toHaveBeenCalledTimes(1);
    expect(scheduleSave).not.toHaveBeenCalled();
  });

  it('全走者終端 (closing) からの取消で revertFromClosing 連動して schedule.save が呼ばれる', async () => {
    const { runRepo, liveScheduleRepository, runSave, scheduleSave } = mockRepos(
      finishedSoloRun(),
      closingSchedule(),
    );
    const useCase = new EditRunnerResultUseCase({
      runRepository: runRepo,
      liveScheduleRepository,
    });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-1',
      action: 'revert',
    });
    expect(isOk(result)).toBe(true);
    expect(runSave).toHaveBeenCalledTimes(1);
    expect(scheduleSave).toHaveBeenCalledTimes(1);
  });
});
