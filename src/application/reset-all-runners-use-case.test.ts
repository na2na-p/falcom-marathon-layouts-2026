import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';

import { ResetAllRunnersUseCase } from '@/application/reset-all-runners-use-case';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import { Run } from '@/domain/run/run';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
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

const emptyScheduleRepository: LiveScheduleRepository = {
  load: () => LiveSchedule.create({ entries: [] }),
  save: () => ok(undefined),
};

describe('ResetAllRunnersUseCase (master shortcut)', () => {
  it('Run.reset で anchor 破棄 + 全走者 → notStarted', async () => {
    const { repo, save } = mockRepo(runningRun());
    const useCase = new ResetAllRunnersUseCase({
      runRepository: repo, liveScheduleRepository: emptyScheduleRepository,
    });
    const result = await useCase.execute({ gameId: 'g-1' });
    expect(isOk(result)).toBe(true);
    const saved = save.mock.calls[0]?.[0];
    expect(saved?.anchor).toBeUndefined();
    expect(saved?.runnerStates.every((rs) => rs.status === 'notStarted')).toBe(true);
  });

  it('Run 不在は NOT_FOUND', async () => {
    const { repo } = mockRepo(undefined);
    const useCase = new ResetAllRunnersUseCase({
      runRepository: repo, liveScheduleRepository: emptyScheduleRepository,
    });
    const result = await useCase.execute({ gameId: 'g-1' });
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
  });
});

it('枠継続中の全走者リセットは現在枠へ戻し完了値を取り消す', async () => {
  const finished = Run.reconstruct({
    ...runningRun().toSnapshot(),
    runnerStates: [{
      performerId: 'p-1', status: 'finished', pausedAccumulationSeconds: 0, finishTimeSeconds: 60,
    }],
  });
  const schedule = LiveSchedule.create({ entries: [{
    gameId: 'g-1', status: 'closing', prepTimeSeconds: 0,
    actualStartTime: NOW, completedAt: '2026-06-21T13:01:00.000Z',
    runnerResults: [{ performerId: 'p-1', finishTimeSeconds: 60 }],
  }] });
  if (!isOk(finished) || !isOk(schedule)) throw new Error('テスト前提');
  const load = vi.fn(() => schedule);
  const scheduleRepository: LiveScheduleRepository = {
    load,
    save: (value) => { load.mockReturnValue(ok(value)); return ok(undefined); },
  };
  const { repo } = mockRepo(finished.data);
  const useCase = new ResetAllRunnersUseCase({ runRepository: repo, liveScheduleRepository: scheduleRepository });
  expect(isOk(await useCase.execute({ gameId: 'g-1' }))).toBe(true);
  const reloaded = scheduleRepository.load();
  if (!isOk(reloaded)) throw new Error('再読込失敗');
  expect(reloaded.data.toSnapshot().entries).toEqual([{
    gameId: 'g-1', status: 'current', prepTimeSeconds: 0,
  }]);
});
