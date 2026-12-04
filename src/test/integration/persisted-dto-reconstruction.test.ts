import { describe, expect, it } from 'vitest';

import type { ActiveRunDTO } from '@/application/run-observation-contract';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import { createGameId } from '@/domain/game/game-id';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import { isOk } from '@/domain/shared/result';
import { createWallClockTime } from '@/domain/time/wall-clock-time';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { GameCatalogReplicantRepository } from '@/infrastructure/replicant/game-catalog-replicant-repository';
import { LiveScheduleReplicantRepository } from '@/infrastructure/replicant/live-schedule-replicant-repository';
import { RunReplicantRepository } from '@/infrastructure/replicant/run-replicant-repository';

const ANCHOR_ISO = '2026-06-21T10:00:00.000Z';

const buildGameCatalogDTO = (): GameCatalogDTO => ({
  games: [{
    id: 'game-restored',
    title: '復元対象ゲーム',
    estimateSeconds: 1800,
    defaultPrepSeconds: 120,
    performers: [{ id: 'p-runner-1', displayName: '走者甲', role: 'runner' }],
  }],
});

const buildLiveScheduleDTO = (): LiveScheduleDTO => ({
  entries: [
    { gameId: 'game-restored', status: 'current', scheduledStartTime: ANCHOR_ISO, prepTimeSeconds: 120 },
    {
      gameId: 'game-next', status: 'scheduled',
      scheduledStartTime: '2026-06-21T11:00:00.000Z', prepTimeSeconds: 120,
    },
  ],
});

const buildActiveRunDTO = (): ActiveRunDTO => ({
  run: {
    gameId: 'game-restored',
    anchor: { actualStartTime: ANCHOR_ISO },
    correctionOffsetSeconds: 0,
    runnerStates: [{ performerId: 'p-runner-1', status: 'running', pausedAccumulationSeconds: 0 }],
  },
});

describe('既存DTOの再構成', () => {
  it('カタログの既存DTOからゲームと走者を読み取れる', () => {
    const repo = new GameCatalogReplicantRepository({ value: buildGameCatalogDTO() }, NOOP_ERROR_REPORTER);
    const gameId = createGameId('game-restored');
    if (!isOk(gameId)) throw new Error('テスト前提崩れ: GameId');

    const loaded = repo.load();

    expect(isOk(loaded)).toBe(true);
    if (!isOk(loaded)) throw new Error('unreachable');
    const found = loaded.data.findById(gameId.data);
    expect(found?.title).toBe('復元対象ゲーム');
    expect(found?.estimate).toBe(1800);
    expect(found?.toSnapshot().performers).toHaveLength(1);
  });

  it('進行の既存DTOから現在のエントリと順序を読み取れる', () => {
    const dto = buildLiveScheduleDTO();
    const repo = new LiveScheduleReplicantRepository({ value: dto }, NOOP_ERROR_REPORTER);

    const loaded = repo.load();

    expect(isOk(loaded)).toBe(true);
    if (!isOk(loaded)) throw new Error('unreachable');
    expect(loaded.data.toSnapshot()).toEqual(dto);
  });

  it('計測中の既存DTOから状態とアンカーを復元し、30秒後の経過を算出する', () => {
    const repo = new RunReplicantRepository({ value: buildActiveRunDTO() }, NOOP_ERROR_REPORTER);
    const gameId = createGameId('game-restored');
    const now = createWallClockTime('2026-06-21T10:00:30.000Z');
    if (!isOk(gameId) || !isOk(now)) throw new Error('テスト前提崩れ: 時刻またはGameId');

    const found = repo.findByGameId(gameId.data);

    expect(isOk(found)).toBe(true);
    if (!isOk(found)) throw new Error('unreachable');
    expect(found.data).toBeDefined();
    expect(found.data?.gameId).toBe('game-restored');
    expect(found.data?.timerStatus).toBe('running');
    expect(found.data?.anchor?.actualStartTime).toBe(ANCHOR_ISO);
    expect(found.data?.elapsedAt(now.data)).toBe(30);
  });
});
