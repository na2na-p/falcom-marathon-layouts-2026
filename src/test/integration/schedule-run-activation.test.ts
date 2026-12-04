import { expect, it } from 'vitest';

import { InsertBackupUseCase } from '@/application/insert-backup-use-case';
import type { ActiveRunDTO } from '@/application/run-observation-contract';
import { StartRunnerUseCase } from '@/application/start-runner-use-case';
import type { CreateGameParams } from '@/domain/game/game';
import { Game } from '@/domain/game/game';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import { isOk } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { GameCatalogReplicantRepository } from '@/infrastructure/replicant/game-catalog-replicant-repository';
import { LiveScheduleReplicantRepository } from '@/infrastructure/replicant/live-schedule-replicant-repository';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';
import { RunReplicantRepository } from '@/infrastructure/replicant/run-replicant-repository';

const createMockGame = (overrides: Partial<CreateGameParams> = {}): Game => {
  const game = Game.create({
    id: 'backup', title: '予備ゲーム', estimateSeconds: 1200, defaultPrepSeconds: 600,
    performers: [{ id: 'runner-1', displayName: '走者', role: 'runner' }], ...overrides,
  });
  if (!isOk(game)) throw new Error(game.error.message);
  return game.data;
};

it('空の進行へ差し込んだバックアップの計測を開始できる', async () => {
  const activeRun: ReplicantValueStore<ActiveRunDTO> = { value: { run: null } };
  const schedule: ReplicantValueStore<LiveScheduleDTO> = { value: { entries: [] } };
  const repository = new RunReplicantRepository(activeRun, NOOP_ERROR_REPORTER);
  const useCase = new InsertBackupUseCase({
    liveScheduleRepository: new LiveScheduleReplicantRepository(schedule, NOOP_ERROR_REPORTER),
    gameCatalogRepository: new GameCatalogReplicantRepository(
      { value: { games: [createMockGame().toSnapshot()] } }, NOOP_ERROR_REPORTER,
    ),
    runRepository: repository,
  });
  expect((await useCase.execute({ gameId: 'backup', position: 0 })).success).toBe(true);
  const start = new StartRunnerUseCase({ runRepository: repository });
  expect((await start.execute({
    gameId: 'backup', performerId: 'runner-1', now: '2026-06-21T10:00:00.000Z',
  })).success).toBe(true);
  expect(activeRun.value?.run?.runnerStates[0]?.status).toBe('running');
});
