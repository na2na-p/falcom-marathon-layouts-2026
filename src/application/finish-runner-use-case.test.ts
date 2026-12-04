import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';

import { FinishRunnerUseCase } from '@/application/finish-runner-use-case';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import { Run } from '@/domain/run/run';
import { isErr, isOk, ok } from '@/domain/shared/result';

const NOW = '2026-06-21T13:00:00.000Z';
const FINISH_NOW = '2026-06-21T13:30:00.000Z';

const parallelRun = (status1: 'running' | 'finished' | 'notStarted' = 'running'): Run => {
  const r = Run.reconstruct({
    gameId: 'g-1',
    anchor: { actualStartTime: NOW },
    correctionOffsetSeconds: 0,
    runnerStates: [
      status1 === 'finished'
        ? {
            performerId: 'p-1',
            status: 'finished',
            pausedAccumulationSeconds: 0,
            finishTimeSeconds: 100,
          }
        : { performerId: 'p-1', status: status1, pausedAccumulationSeconds: 0 },
      { performerId: 'p-2', status: 'running', pausedAccumulationSeconds: 0 },
    ],
  });
  if (!isOk(r)) throw new Error('test prep');
  return r.data;
};

const terminatedRun = (): Run => {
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
      {
        performerId: 'p-2',
        status: 'finished',
        pausedAccumulationSeconds: 0,
        finishTimeSeconds: 120,
      },
    ],
  });
  if (!isOk(r)) throw new Error('test prep');
  return r.data;
};

const makeSchedule = (
  status1: 'current' | 'closing' = 'current',
): LiveSchedule => {
  const r = LiveSchedule.create({
    entries: [
      status1 === 'closing'
        ? { gameId: 'g-1', status: 'closing', actualStartTime: NOW }
        : { gameId: 'g-1', status: 'current' },
      { gameId: 'g-next', status: 'scheduled' },
    ],
  });
  if (!isOk(r)) throw new Error('test prep');
  return r.data;
};

const mockRepos = (
  run: Run | undefined,
  schedule: LiveSchedule = makeSchedule(),
): {
  readonly runRepo: RunRepository;
  readonly liveScheduleRepository: LiveScheduleRepository;
  readonly runSave: Mock;
  readonly scheduleSave: Mock;
} => {
  const runSave = vi.fn(() => ok(undefined));
  const scheduleSave = vi.fn(() => ok(undefined));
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

describe('FinishRunnerUseCase', () => {
  it('部分完走 (他走者は走行中) では schedule.save は呼ばれない (Run.save のみ)', async () => {
    const { runRepo, liveScheduleRepository, runSave, scheduleSave } = mockRepos(
      parallelRun('running'),
    );
    const useCase = new FinishRunnerUseCase({
      runRepository: runRepo,
      liveScheduleRepository,
    });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-1',
      now: FINISH_NOW,
    });
    expect(isOk(result)).toBe(true);
    expect(runSave).toHaveBeenCalledTimes(1);
    expect(scheduleSave).not.toHaveBeenCalled();
  });

  it('全走者完走時のみ schedule.markClosing が連動して schedule.save が呼ばれる', async () => {
    const { runRepo, liveScheduleRepository, runSave, scheduleSave } = mockRepos(
      parallelRun('finished'),
    );
    const useCase = new FinishRunnerUseCase({
      runRepository: runRepo,
      liveScheduleRepository,
    });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-2',
      now: FINISH_NOW,
    });
    expect(isOk(result)).toBe(true);
    expect(runSave).toHaveBeenCalledTimes(1);
    expect(scheduleSave).toHaveBeenCalledTimes(1);
    // markClosing の吸収で entry に壁時計の完了瞬間 (completedAt = now) が書き込まれる。
    const saved: unknown = scheduleSave.mock.calls[0]?.[0];
    if (!(saved instanceof LiveSchedule)) {
      throw new Error('schedule.save の引数が LiveSchedule ではない');
    }
    const closingEntry = saved.toSnapshot().entries[0];
    expect(closingEntry?.status).toBe('closing');
    expect(closingEntry?.completedAt).toBe(FINISH_NOW);
    expect(closingEntry?.actualStartTime).toBe(NOW);
  });

  it('再送: 対象走者が終端済みで schedule=current なら markClosing まで収束する (Run save は省略)', async () => {
    const { runRepo, liveScheduleRepository, runSave, scheduleSave } = mockRepos(
      terminatedRun(),
    );
    const useCase = new FinishRunnerUseCase({
      runRepository: runRepo,
      liveScheduleRepository,
    });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-2',
      now: FINISH_NOW,
    });
    expect(isOk(result)).toBe(true);
    expect(runSave).not.toHaveBeenCalled();
    expect(scheduleSave).toHaveBeenCalledTimes(1);
  });

  it('再送: 対象走者が終端済みで schedule=closing 済みなら全体を no-op 成功とする', async () => {
    const { runRepo, liveScheduleRepository, runSave, scheduleSave } = mockRepos(
      terminatedRun(),
      makeSchedule('closing'),
    );
    const useCase = new FinishRunnerUseCase({
      runRepository: runRepo,
      liveScheduleRepository,
    });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-2',
      now: FINISH_NOW,
    });
    expect(isOk(result)).toBe(true);
    expect(runSave).not.toHaveBeenCalled();
    expect(scheduleSave).not.toHaveBeenCalled();
  });

  it('notStarted 走者への finish は CONFLICT (収束扱いしない)', async () => {
    const { runRepo, liveScheduleRepository, runSave, scheduleSave } = mockRepos(
      parallelRun('notStarted'),
    );
    const useCase = new FinishRunnerUseCase({
      runRepository: runRepo,
      liveScheduleRepository,
    });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-1',
      now: FINISH_NOW,
    });
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.code).toBe('CONFLICT');
    expect(runSave).not.toHaveBeenCalled();
    expect(scheduleSave).not.toHaveBeenCalled();
  });

  it('Run 不在は NOT_FOUND', async () => {
    const { runRepo, liveScheduleRepository } = mockRepos(undefined);
    const useCase = new FinishRunnerUseCase({
      runRepository: runRepo,
      liveScheduleRepository,
    });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-1',
      now: FINISH_NOW,
    });
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
  });
});
