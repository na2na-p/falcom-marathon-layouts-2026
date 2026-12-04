import { describe, expect, it } from 'vitest';

import { LiveSchedule, type LiveScheduleDTO } from '@/domain/progress/live-schedule';
import { isErr, isOk } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { LiveScheduleReplicantRepository } from '@/infrastructure/replicant/live-schedule-replicant-repository';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

describe('LiveScheduleReplicantRepository', () => {
  describe('load', () => {
    it('replicant.value=undefined のとき空進行を返す(未宣言状態の安全な復元)', () => {
      const replicant: ReplicantValueStore<LiveScheduleDTO> = { value: undefined };
      const repo = new LiveScheduleReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.load();

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toSnapshot().entries).toEqual([]);
    });

    it('replicant.value=妥当な DTO のとき LiveSchedule.reconstruct で再構成して返す', () => {
      // at-rest 不変条件 [entries > 0 ⇒ current 1 件] を満たす DTO で復元成功を検証する。
      const dto: LiveScheduleDTO = {
        entries: [
          {
            gameId: 'game-1',
            status: 'current',
            scheduledStartTime: '2026-06-21T10:00:00.000Z',
            prepTimeSeconds: 300,
          },
        ],
      };
      const replicant: ReplicantValueStore<LiveScheduleDTO> = { value: dto };
      const repo = new LiveScheduleReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.load();

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toSnapshot().entries).toHaveLength(1);
      expect(result.data.toSnapshot().entries[0]?.gameId).toBe('game-1');
    });

    it('at-rest 不変条件違反の DTO(entries > 0 + current 0 件)を INVARIANT として伝播する', () => {
      // load 時点で「current が立っていない状態を持ち続ける」ことを禁ずる責務を repository から
      // domain (LiveSchedule.reconstruct) へ委譲し、復旧は application 層が ensureCurrent で行う。
      const invalid: LiveScheduleDTO = {
        entries: [
          {
            gameId: 'game-1',
            status: 'scheduled',
            scheduledStartTime: '2026-06-21T10:00:00.000Z',
          },
        ],
      };
      const replicant: ReplicantValueStore<LiveScheduleDTO> = { value: invalid };
      const repo = new LiveScheduleReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.load();

      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('INVARIANT');
    });

    it('DTO の不変条件違反(現在>1件等)を VALIDATION として伝播する', () => {
      const invalid: LiveScheduleDTO = {
        entries: [
          { gameId: 'a', status: 'current' },
          { gameId: 'b', status: 'current' },
        ],
      };
      const replicant: ReplicantValueStore<LiveScheduleDTO> = { value: invalid };
      const repo = new LiveScheduleReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.load();

      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('VALIDATION');
    });
  });

  describe('save', () => {
    it('schedule.toSnapshot() を replicant.value に書き込んで成功を返す', () => {
      const replicant: ReplicantValueStore<LiveScheduleDTO> = { value: undefined };
      const repo = new LiveScheduleReplicantRepository(replicant, NOOP_ERROR_REPORTER);
      const schedule = LiveSchedule.create({
        entries: [
          {
            gameId: 'game-x',
            status: 'scheduled',
            scheduledStartTime: '2026-06-21T11:00:00.000Z',
          },
        ],
      });
      if (!isOk(schedule)) throw new Error('テスト前提崩れ');

      const result = repo.save(schedule.data);

      expect(isOk(result)).toBe(true);
      expect(replicant.value?.entries[0]?.gameId).toBe('game-x');
    });

    it('replicant.value 代入が例外を投げたとき EXTERNAL でラップする', () => {
      const throwing: ReplicantValueStore<LiveScheduleDTO> = Object.defineProperty(
        { value: undefined },
        'value',
        {
          get: () => undefined,
          set: () => {
            throw new Error('schema violation');
          },
        },
      );
      const repo = new LiveScheduleReplicantRepository(throwing, NOOP_ERROR_REPORTER);
      const empty = LiveSchedule.create({ entries: [] });
      if (!isOk(empty)) throw new Error('テスト前提崩れ');

      const result = repo.save(empty.data);

      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('EXTERNAL');
    });
  });
});
