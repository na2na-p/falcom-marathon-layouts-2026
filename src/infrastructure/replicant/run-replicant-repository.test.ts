import { describe, expect, it } from 'vitest';

import type { ActiveRunDTO } from '@/application/run-observation-contract';
import { createGameId, type GameId } from '@/domain/game/game-id';
import { createPerformerId, type PerformerId } from '@/domain/performer/performer-id';
import { Run } from '@/domain/run/run';
import { isErr, isOk } from '@/domain/shared/result';
import { createWallClockTime, type WallClockTime } from '@/domain/time/wall-clock-time';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';
import { RunReplicantRepository } from '@/infrastructure/replicant/run-replicant-repository';

// テスト用に GameId / PerformerId / WallClockTime を安全に取り出す共通ヘルパ
// (VO 不変条件は本テストの関心外のため失敗を例外で打ち切る)。
const buildGameId = (raw: string): GameId => {
  const r = createGameId(raw);
  if (!isOk(r)) throw new Error('テスト前提崩れ: GameId 構築失敗');
  return r.data;
};
const buildPerformerId = (raw: string): PerformerId => {
  const r = createPerformerId(raw);
  if (!isOk(r)) throw new Error('テスト前提崩れ: PerformerId 構築失敗');
  return r.data;
};
const buildWallClockTime = (iso: string): WallClockTime => {
  const r = createWallClockTime(iso);
  if (!isOk(r)) throw new Error('テスト前提崩れ: WallClockTime 構築失敗');
  return r.data;
};

const buildStartedRun = (gameIdRaw: string): Run => {
  const created = Run.create(buildGameId(gameIdRaw), [
    buildPerformerId('p-1'),
  ]);
  if (!isOk(created)) throw new Error('テスト前提崩れ: Run.create 失敗');
  const startResult = created.data.start(
    buildWallClockTime('2026-06-21T10:00:00.000Z'),
  );
  if (!isOk(startResult)) throw new Error('テスト前提崩れ: Run.start 失敗');
  return startResult.data;
};

describe('RunReplicantRepository', () => {
  describe('findByGameId', () => {
    it('replicant.value=undefined のとき undefined を返す(未宣言は失敗ではない)', () => {
      const replicant: ReplicantValueStore<ActiveRunDTO> = { value: undefined };
      const repo = new RunReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.findByGameId(buildGameId('game-1'));

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data).toBeUndefined();
    });

    it('activeRun.run=null のとき undefined を返す(走なし状態)', () => {
      const replicant: ReplicantValueStore<ActiveRunDTO> = { value: { run: null } };
      const repo = new RunReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.findByGameId(buildGameId('game-1'));

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data).toBeUndefined();
    });

    it('activeRun.run.gameId が引数と一致するとき Run.reconstruct を返す', () => {
      const dto = buildStartedRun('game-1').toSnapshot();
      const replicant: ReplicantValueStore<ActiveRunDTO> = { value: { run: dto } };
      const repo = new RunReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.findByGameId(buildGameId('game-1'));

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data?.gameId).toBe('game-1');
    });

    it('activeRun.run.gameId が引数と不一致のとき undefined を返す(別走の取り違え防止)', () => {
      const dto = buildStartedRun('game-1').toSnapshot();
      const replicant: ReplicantValueStore<ActiveRunDTO> = { value: { run: dto } };
      const repo = new RunReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.findByGameId(buildGameId('game-other'));

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data).toBeUndefined();
    });

    it('gameId 不一致なら reconstruct を呼ばずに undefined を返す(DTO 自体が不正でも到達しない)', () => {
      // gameId 空文字は GameId VO 不変条件違反だが、引数 gameId と一致しない経路は reconstruct を呼ばない。
      const invalidDto: ActiveRunDTO = {
        run: {
          gameId: '',
          correctionOffsetSeconds: 0,
          runnerStates: [{ performerId: 'p-1', status: 'running', pausedAccumulationSeconds: 0 }],
        },
      };
      const replicant: ReplicantValueStore<ActiveRunDTO> = { value: invalidDto };
      const repo = new RunReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.findByGameId(buildGameId('game-1'));

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data).toBeUndefined();
    });

    it('一致経路で reconstruct が失敗するとき INTERNAL でラップする', () => {
      const invalidDto: ActiveRunDTO = {
        run: {
          gameId: 'game-1',
          correctionOffsetSeconds: 0,
          runnerStates: [
            {
              performerId: '',
              status: 'running',
              pausedAccumulationSeconds: 0,
            },
          ],
        },
      };
      const replicant: ReplicantValueStore<ActiveRunDTO> = { value: invalidDto };
      const repo = new RunReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.findByGameId(buildGameId('game-1'));

      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('INTERNAL');
    });
  });

  describe('save', () => {
    it('run.toSnapshot() を {run: ...} で包んで replicant.value に書き込む', () => {
      const replicant: ReplicantValueStore<ActiveRunDTO> = { value: { run: null } };
      const repo = new RunReplicantRepository(replicant, NOOP_ERROR_REPORTER);
      const run = buildStartedRun('game-1');

      const result = repo.save(run);

      expect(isOk(result)).toBe(true);
      expect(replicant.value?.run?.gameId).toBe('game-1');
    });

    it('replicant.value 代入が例外を投げたとき EXTERNAL でラップする', () => {
      const throwing: ReplicantValueStore<ActiveRunDTO> = Object.defineProperty(
        { value: undefined },
        'value',
        {
          get: () => undefined,
          set: () => {
            throw new Error('schema violation');
          },
        },
      );
      const repo = new RunReplicantRepository(throwing, NOOP_ERROR_REPORTER);

      const result = repo.save(buildStartedRun('game-1'));

      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('EXTERNAL');
    });
  });

  describe('remove', () => {
    it('引数 gameId が現在保持中の run.gameId と一致するとき {run: null} に書き戻す', () => {
      const dto = buildStartedRun('game-1').toSnapshot();
      const replicant: ReplicantValueStore<ActiveRunDTO> = { value: { run: dto } };
      const repo = new RunReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.remove(buildGameId('game-1'));

      expect(isOk(result)).toBe(true);
      expect(replicant.value?.run).toBeNull();
    });

    it('引数 gameId が現在保持中の run.gameId と不一致のとき no-op で ok を返す(他走を壊さない)', () => {
      const dto = buildStartedRun('game-1').toSnapshot();
      const replicant: ReplicantValueStore<ActiveRunDTO> = { value: { run: dto } };
      const repo = new RunReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.remove(buildGameId('game-other'));

      expect(isOk(result)).toBe(true);
      expect(replicant.value?.run?.gameId).toBe('game-1');
    });

    it('replicant.value=undefined のとき no-op で ok を返す(未宣言は失敗ではない)', () => {
      const replicant: ReplicantValueStore<ActiveRunDTO> = { value: undefined };
      const repo = new RunReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.remove(buildGameId('game-1'));

      expect(isOk(result)).toBe(true);
    });

    it('activeRun.run=null のとき no-op で ok を返す(走なし状態)', () => {
      const replicant: ReplicantValueStore<ActiveRunDTO> = { value: { run: null } };
      const repo = new RunReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.remove(buildGameId('game-1'));

      expect(isOk(result)).toBe(true);
      expect(replicant.value?.run).toBeNull();
    });

    it('replicant.value 代入が例外を投げたとき EXTERNAL でラップする', () => {
      const dto = buildStartedRun('game-1').toSnapshot();
      const throwing: ReplicantValueStore<ActiveRunDTO> = Object.defineProperty(
        { value: { run: dto } },
        'value',
        {
          get: () => ({ run: dto }),
          set: () => {
            throw new Error('schema violation');
          },
        },
      );
      const repo = new RunReplicantRepository(throwing, NOOP_ERROR_REPORTER);

      const result = repo.remove(buildGameId('game-1'));

      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('EXTERNAL');
    });
  });

  describe('removeAll', () => {
    it('保持中の走を gameId を問わず {run: null} に破棄する(リセット専用の明示操作)', () => {
      const dto = buildStartedRun('game-1').toSnapshot();
      const replicant: ReplicantValueStore<ActiveRunDTO> = { value: { run: dto } };
      const repo = new RunReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.removeAll();

      expect(isOk(result)).toBe(true);
      expect(replicant.value?.run).toBeNull();
    });

    it('replicant.value=undefined のとき no-op で ok を返す(未宣言は失敗ではない)', () => {
      const replicant: ReplicantValueStore<ActiveRunDTO> = { value: undefined };
      const repo = new RunReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.removeAll();

      expect(isOk(result)).toBe(true);
    });

    it('activeRun.run=null のとき no-op で ok を返す(走なし状態・冪等)', () => {
      const replicant: ReplicantValueStore<ActiveRunDTO> = { value: { run: null } };
      const repo = new RunReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.removeAll();

      expect(isOk(result)).toBe(true);
      expect(replicant.value?.run).toBeNull();
    });

    it('replicant.value 代入が例外を投げたとき EXTERNAL でラップする', () => {
      const dto = buildStartedRun('game-1').toSnapshot();
      const throwing: ReplicantValueStore<ActiveRunDTO> = Object.defineProperty(
        { value: { run: dto } },
        'value',
        {
          get: () => ({ run: dto }),
          set: () => {
            throw new Error('schema violation');
          },
        },
      );
      const repo = new RunReplicantRepository(throwing, NOOP_ERROR_REPORTER);

      const result = repo.removeAll();

      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('EXTERNAL');
    });

    it('永続 DTO の gameId が VO 不変条件を満たさないとき err を返す(破損相当)', () => {
      const invalidDto: ActiveRunDTO = {
        run: {
          gameId: '',
          correctionOffsetSeconds: 0,
          runnerStates: [
            {
              performerId: 'p-1',
              status: 'running',
              pausedAccumulationSeconds: 0,
            },
          ],
        },
      };
      const replicant: ReplicantValueStore<ActiveRunDTO> = { value: invalidDto };
      const repo = new RunReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.removeAll();

      expect(isErr(result)).toBe(true);
    });
  });
});
