import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';

import { ResumeRunnerUseCase } from '@/application/resume-runner-use-case';
import type { RunRepository } from '@/domain/repository/run-repository';
import { Run } from '@/domain/run/run';
import { isErr, isOk, ok } from '@/domain/shared/result';

const START = '2026-06-21T13:00:00.000Z';
const PAUSED_AT = '2026-06-21T13:01:00.000Z';
const RESUME_AT = '2026-06-21T13:02:00.000Z';

const pausedRun = (): Run => {
  const r = Run.reconstruct({
    gameId: 'g-1',
    anchor: { actualStartTime: START },
    correctionOffsetSeconds: 0,
    runnerStates: [
      {
        performerId: 'p-1',
        status: 'paused',
        pausedAccumulationSeconds: 0,
        lastPausedAt: PAUSED_AT,
      },
      {
        performerId: 'p-2',
        status: 'paused',
        pausedAccumulationSeconds: 0,
        lastPausedAt: PAUSED_AT,
      },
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

describe('ResumeRunnerUseCase', () => {
  it('当該走者を paused → running に遷移させ Repository.save が呼ばれる (他走者は paused 維持)', async () => {
    const { repo, save } = mockRepo(pausedRun());
    const useCase = new ResumeRunnerUseCase({ runRepository: repo });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-1',
      now: RESUME_AT,
    });
    expect(isOk(result)).toBe(true);
    const saved = save.mock.calls[0]?.[0];
    if (saved === undefined) throw new Error('Run が保存されていません');
    const target = saved.runnerStates.find((rs) => rs.performerId === 'p-1');
    const other = saved.runnerStates.find((rs) => rs.performerId === 'p-2');
    expect(target?.status).toBe('running');
    expect(other?.status).toBe('paused');
  });

  it('Run 不在は NOT_FOUND', async () => {
    const { repo } = mockRepo(undefined);
    const useCase = new ResumeRunnerUseCase({ runRepository: repo });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-1',
      now: RESUME_AT,
    });
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
  });
});
