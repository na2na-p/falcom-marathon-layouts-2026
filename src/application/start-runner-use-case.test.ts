import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';

import { StartRunnerUseCase } from '@/application/start-runner-use-case';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { RunDTO } from '@/domain/run/run';
import { Run } from '@/domain/run/run';
import { isErr, isOk, ok } from '@/domain/shared/result';

const NOW = '2026-06-21T13:00:00.000Z';

const makeRun = (dto: RunDTO): Run => {
  const r = Run.reconstruct(dto);
  if (!isOk(r)) throw new Error('test run');
  return r.data;
};

const notStartedRun = (): Run =>
  makeRun({
    gameId: 'g-1',
    correctionOffsetSeconds: 0,
    runnerStates: [
      { performerId: 'p-1', status: 'notStarted', pausedAccumulationSeconds: 0 },
      { performerId: 'p-2', status: 'notStarted', pausedAccumulationSeconds: 0 },
    ],
  });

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

describe('StartRunnerUseCase', () => {
  it('個別開始で対象走者だけを開始し、生成したアンカーとともに保存する', async () => {
    const { repo, save } = mockRepo(notStartedRun());
    const useCase = new StartRunnerUseCase({ runRepository: repo });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-1',
      now: NOW,
    });
    expect(isOk(result)).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    const saved = save.mock.calls[0]?.[0];
    if (saved === undefined) throw new Error('Run が保存されていません');
    expect(saved.anchor?.actualStartTime).toBe(NOW);
    expect(saved.toSnapshot().runnerStates.map(({ performerId, status }) => ({ performerId, status }))).toEqual([
      { performerId: 'p-1', status: 'running' },
      { performerId: 'p-2', status: 'notStarted' },
    ]);
  });

  it('対象 Run 不在は NOT_FOUND', async () => {
    const { repo } = mockRepo(undefined);
    const useCase = new StartRunnerUseCase({ runRepository: repo });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-1',
      now: NOW,
    });
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
  });

  it('走者が走に居ない場合は NOT_FOUND を伝播する', async () => {
    const { repo } = mockRepo(notStartedRun());
    const useCase = new StartRunnerUseCase({ runRepository: repo });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-X',
      now: NOW,
    });
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
  });

  it('当該走者が notStarted でない場合は CONFLICT', async () => {
    const run = makeRun({
      gameId: 'g-1',
      anchor: { actualStartTime: NOW },
      correctionOffsetSeconds: 0,
      runnerStates: [
        { performerId: 'p-1', status: 'running', pausedAccumulationSeconds: 0 },
      ],
    });
    const { repo } = mockRepo(run);
    const useCase = new StartRunnerUseCase({ runRepository: repo });
    const result = await useCase.execute({
      gameId: 'g-1',
      performerId: 'p-1',
      now: NOW,
    });
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.code).toBe('CONFLICT');
  });

  // GameId 不正の早期失敗 (Repository を叩かない契約)。
  it('不正な gameId は VALIDATION を返し Repository に触れない', async () => {
    const { repo, save } = mockRepo(notStartedRun());
    const findSpy = vi.spyOn(repo, 'findByGameId');
    const useCase = new StartRunnerUseCase({ runRepository: repo });
    const result = await useCase.execute({
      gameId: '',
      performerId: 'p-1',
      now: NOW,
    });
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    expect(findSpy).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

});
