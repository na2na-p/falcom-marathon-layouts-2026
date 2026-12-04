import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';

import { PauseRunnerUseCase } from '@/application/pause-runner-use-case';
import type { RunRepository } from '@/domain/repository/run-repository';
import { Run } from '@/domain/run/run';
import { isErr, isOk, ok } from '@/domain/shared/result';

const NOW = '2026-06-21T13:00:00.000Z';

const runningRun = (): Run => {
  const r = Run.reconstruct({
    gameId: 'g-1',
    anchor: { actualStartTime: NOW },
    correctionOffsetSeconds: 0,
    runnerStates: [
      { performerId: 'p-1', status: 'running', pausedAccumulationSeconds: 0 },
      { performerId: 'p-2', status: 'running', pausedAccumulationSeconds: 0 },
    ],
  });
  if (!isOk(r)) throw new Error('test prep');
  return r.data;
};

const mockRepo = (
  run: Run | undefined,
): { readonly repo: RunRepository; readonly save: Mock<RunRepository['save']> } => {
  const save = vi.fn<RunRepository['save']>(() => ok(undefined));
  const repo: RunRepository = {
    findByGameId: () => ok(run),
    save,
    remove: () => ok(undefined),
    removeAll: () => ok(undefined),
  };
  return { repo, save };
};

describe('PauseRunnerUseCase', () => {
  it('当該走者を running → paused に遷移させ Repository.save が呼ばれる', async () => {
    const { repo, save } = mockRepo(runningRun());
    const useCase = new PauseRunnerUseCase({ runRepository: repo });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-1',
      now: NOW,
    });
    expect(isOk(result)).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    const saved = save.mock.calls[0]?.[0];
    if (saved === undefined) throw new Error('Run が保存されていません');
    const target = saved.runnerStates.find((rs) => rs.performerId === 'p-1');
    const other = saved.runnerStates.find((rs) => rs.performerId === 'p-2');
    expect(target?.status).toBe('paused');
    // 他走者は影響を受けない (per-runner 操作の負保証)。
    expect(other?.status).toBe('running');
  });

  it('Run 不在は NOT_FOUND', async () => {
    const { repo } = mockRepo(undefined);
    const useCase = new PauseRunnerUseCase({ runRepository: repo });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-1',
      now: NOW,
    });
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
  });

  it('対象走者が running でない場合は CONFLICT', async () => {
    const r = Run.reconstruct({
      gameId: 'g-1',
      anchor: { actualStartTime: NOW },
      correctionOffsetSeconds: 0,
      runnerStates: [
        { performerId: 'p-1', status: 'paused', pausedAccumulationSeconds: 0, lastPausedAt: NOW },
      ],
    });
    if (!isOk(r)) throw new Error('test prep');
    const { repo } = mockRepo(r.data);
    const useCase = new PauseRunnerUseCase({ runRepository: repo });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-1',
      now: NOW,
    });
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.code).toBe('CONFLICT');
  });
});
