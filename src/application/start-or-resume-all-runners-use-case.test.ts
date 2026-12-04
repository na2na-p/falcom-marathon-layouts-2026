import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';

import { StartOrResumeAllRunnersUseCase } from '@/application/start-or-resume-all-runners-use-case';
import type { RunRepository } from '@/domain/repository/run-repository';
import { Run } from '@/domain/run/run';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, isOk, ok } from '@/domain/shared/result';

const NOW = '2026-06-21T13:00:00.000Z';
const RESUME_AT = '2026-06-21T13:02:00.000Z';

const notStartedRun = (): Run => {
  const r = Run.reconstruct({
    gameId: 'g-1',
    correctionOffsetSeconds: 0,
    runnerStates: [
      { performerId: 'p-1', status: 'notStarted', pausedAccumulationSeconds: 0 },
      { performerId: 'p-2', status: 'notStarted', pausedAccumulationSeconds: 0 },
    ],
  });
  if (!isOk(r)) throw new Error('test prep');
  return r.data;
};

const pausedRun = (): Run => {
  const r = Run.reconstruct({
    gameId: 'g-1',
    anchor: { actualStartTime: NOW },
    correctionOffsetSeconds: 0,
    runnerStates: [
      {
        performerId: 'p-1',
        status: 'paused',
        pausedAccumulationSeconds: 0,
        lastPausedAt: NOW,
      },
    ],
  });
  if (!isOk(r)) throw new Error('test prep');
  return r.data;
};

const runningRun = (): Run => {
  const r = Run.reconstruct({
    gameId: 'g-1',
    anchor: { actualStartTime: NOW },
    correctionOffsetSeconds: 0,
    runnerStates: [
      { performerId: 'p-1', status: 'running', pausedAccumulationSeconds: 0 },
    ],
  });
  if (!isOk(r)) throw new Error('test prep');
  return r.data;
};

const mockRepo = (
  run: Run | undefined,
): { readonly repo: RunRepository; readonly save: Mock<(run: Run) => Result<void, AppError>> } => {
  const save = vi.fn<(run: Run) => Result<void, AppError>>(() => ok(undefined));
  const repo: RunRepository = {
    findByGameId: () => ok(run),
    save,
    remove: () => ok(undefined),
    removeAll: () => ok(undefined),
  };
  return { repo, save };
};

describe('StartOrResumeAllRunnersUseCase (master shortcut)', () => {
  it('timerStatus=notStarted なら Run.start (アンカー生成 + 全走者 → running)', async () => {
    const { repo, save } = mockRepo(notStartedRun());
    const useCase = new StartOrResumeAllRunnersUseCase({ runRepository: repo });
    const result = await useCase.execute({ gameId: 'g-1', now: NOW });
    expect(isOk(result)).toBe(true);
    const saved = save.mock.calls[0]?.[0];
    expect(saved?.anchor?.actualStartTime).toBe(NOW);
    expect(saved?.runnerStates.every((rs) => rs.status === 'running')).toBe(true);
  });

  it('timerStatus=paused なら Run.resume (全 paused → running)', async () => {
    const { repo, save } = mockRepo(pausedRun());
    const useCase = new StartOrResumeAllRunnersUseCase({ runRepository: repo });
    const result = await useCase.execute({ gameId: 'g-1', now: RESUME_AT });
    expect(isOk(result)).toBe(true);
    const saved = save.mock.calls[0]?.[0];
    expect(saved?.runnerStates.every((rs) => rs.status === 'running')).toBe(true);
  });

  it('timerStatus=running は CONFLICT (master shortcut の意味なし)', async () => {
    const { repo } = mockRepo(runningRun());
    const useCase = new StartOrResumeAllRunnersUseCase({ runRepository: repo });
    const result = await useCase.execute({ gameId: 'g-1', now: NOW });
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.code).toBe('CONFLICT');
  });

  it('Run 不在は NOT_FOUND', async () => {
    const { repo } = mockRepo(undefined);
    const useCase = new StartOrResumeAllRunnersUseCase({ runRepository: repo });
    const result = await useCase.execute({ gameId: 'g-1', now: NOW });
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
  });
});
