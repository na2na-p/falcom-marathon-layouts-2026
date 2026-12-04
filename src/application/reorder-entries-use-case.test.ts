
import { describe, expect, it, vi } from 'vitest';


import { ReorderEntriesUseCase } from '@/application/reorder-entries-use-case';
import type {
  LiveScheduleDTO,
} from '@/domain/progress/live-schedule';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isOk, ok } from '@/domain/shared/result';

type ReorderEntriesInput =
  Parameters<ReorderEntriesUseCase['execute']>[0];

type CreateLiveScheduleParams =
  Parameters<typeof LiveSchedule.create>[0];

// 検証済み LiveSchedule を組み立てる最小ヘルパ。前提崩れは即停止して原因を局所化する。
const makeSchedule = (params: CreateLiveScheduleParams): LiveSchedule => {
  const created = LiveSchedule.create(params);
  if (!isOk(created)) throw new Error('テスト前提崩れ: LiveSchedule.create 失敗');
  return created.data;
};

// load/save をモックする最小 LiveScheduleRepository。
type ScheduleSaveMock = ReturnType<
  typeof vi.fn<(schedule: LiveSchedule) => Result<void, AppError>>
>;
type MockScheduleRepository = LiveScheduleRepository & {
  readonly saveMock: ScheduleSaveMock;
};
const mockScheduleRepository = (
  loadResult: Result<LiveSchedule, AppError>,
  saveResult: Result<void, AppError> = ok(undefined),
): MockScheduleRepository => {
  const saveMock: ScheduleSaveMock = vi.fn(() => saveResult);
  return {
    load: () => loadResult,
    save: saveMock,
    saveMock,
  };
};

// save に最後に渡された LiveSchedule の DTO 投影を取得する(状態検証用)。
const lastSavedSnapshot = (
  repo: MockScheduleRepository,
): LiveScheduleDTO | undefined => {
  const calls = repo.saveMock.mock.calls;
  const lastCall = calls[calls.length - 1];
  return lastCall === undefined ? undefined : lastCall[0].toSnapshot();
};

describe('ReorderEntriesUseCase', () => {
  describe('execute(正常系)', () => {
    it('scheduled 同士の並べ替えを保存し、非 scheduled(current)は位置固定で状態不変', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
          { gameId: 'g3', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      // g1(current)は index 0 固定・g2/g3(scheduled)のみ入替える。
      const input: ReorderEntriesInput = { newOrder: ['g1', 'g3', 'g2'] };

      const useCase = new ReorderEntriesUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      expect(scheduleRepo.saveMock).toHaveBeenCalledTimes(1);
      const saved = lastSavedSnapshot(scheduleRepo);
      expect(saved?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g1', 'current'],
        ['g3', 'scheduled'],
        ['g2', 'scheduled'],
      ]);
      // 「現在は高々1」は並べ替えでも維持される。
      expect(saved?.entries.filter((e) => e.status === 'current').length).toBe(
        1,
      );
    });
  });

  describe('execute(VALIDATION 系)', () => {
    it('現在(current)を動かす並べ替えは tier 不変条件違反の VALIDATION を伝播し save には触れない', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      // g2 を index 0 に置くと current(g1)が index 1 へずれる = tier 越境。
      const input: ReorderEntriesInput = { newOrder: ['g2', 'g1'] };

      const useCase = new ReorderEntriesUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('VALIDATION');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('集合に過不足(欠落)があれば LiveSchedule.reorder の VALIDATION を伝播し save には触れない', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: ReorderEntriesInput = { newOrder: ['g1'] };

      const useCase = new ReorderEntriesUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('VALIDATION');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('未知 gameId が混在する新順序は VALIDATION を伝播し save には触れない', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: ReorderEntriesInput = { newOrder: ['g1', 'gx'] };

      const useCase = new ReorderEntriesUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('VALIDATION');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });
  });

  describe('execute(Repository 失敗系)', () => {
    it('liveScheduleRepository.load 失敗は Result.error を伝播し save には触れない', async () => {
      const loadErr = appError('VALIDATION', '永続 LiveSchedule の再構成に失敗');
      const scheduleRepo = mockScheduleRepository(err(loadErr));
      const input: ReorderEntriesInput = { newOrder: ['g1'] };

      const useCase = new ReorderEntriesUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(loadErr);
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('liveScheduleRepository.save 失敗(EXTERNAL 書込失敗)は Result.error を伝播する', async () => {
      const saveErr = appError('EXTERNAL', 'Replicant 書込失敗');
      // tier 不変条件を満たす scheduled 同士の並べ替えで save 経路まで到達させる。
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'scheduled' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule), err(saveErr));
      const input: ReorderEntriesInput = { newOrder: ['g2', 'g1'] };

      const useCase = new ReorderEntriesUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(saveErr);
    });
  });
});
