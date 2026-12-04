
import { describe, expect, it, vi } from 'vitest';


import { SkipEntryUseCase } from '@/application/skip-entry-use-case';
import { GameCatalog } from '@/domain/game/game-catalog';
import type {
  LiveScheduleDTO,
} from '@/domain/progress/live-schedule';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isOk, ok } from '@/domain/shared/result';

type SkipEntryInput =
  Parameters<SkipEntryUseCase['execute']>[0];

type CreateLiveScheduleParams =
  Parameters<typeof LiveSchedule.create>[0];

const createUseCase = (liveScheduleRepository: LiveScheduleRepository): SkipEntryUseCase =>
  new SkipEntryUseCase({
    liveScheduleRepository,
    runRepository: {
      findByGameId: () => ok(undefined),
      save: () => ok(undefined),
      remove: () => ok(undefined),
      removeAll: () => ok(undefined),
    },
    gameCatalogRepository: {
      load: () => GameCatalog.create([]),
      save: () => ok(undefined),
    },
  });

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

describe('SkipEntryUseCase', () => {
  describe('execute(action=skip 正常系)', () => {
    it('予定(scheduled)エントリを中止(cancelled)に遷移して save する', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: SkipEntryInput = { gameId: 'g2', action: 'skip' };

      const useCase = createUseCase(scheduleRepo);
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      expect(scheduleRepo.saveMock).toHaveBeenCalledTimes(1);
      const saved = lastSavedSnapshot(scheduleRepo);
      expect(saved?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g1', 'current'],
        ['g2', 'cancelled'],
      ]);
    });

    it('現在(current)を中止すると次の予定先頭が current へ昇格して save する(ensureCurrent 連動)', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: SkipEntryInput = { gameId: 'g1', action: 'skip' };

      const useCase = createUseCase(scheduleRepo);
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      const saved = lastSavedSnapshot(scheduleRepo);
      expect(saved?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g1', 'cancelled'],
        ['g2', 'current'],
      ]);
      // save 値が at-rest 不変条件を満たし reconstruct 往復で破損しないことを担保する。
      expect(saved !== undefined && isOk(LiveSchedule.reconstruct(saved))).toBe(
        true,
      );
    });

    it('最終の現在(current)を中止すると全終端(active=0・scheduled 皆無)になり reconstruct 往復できる', async () => {
      const schedule = makeSchedule({
        entries: [
          {
            gameId: 'g1',
            status: 'finished',
            actualStartTime: '2026-06-21T10:00:00.000Z',
            finalElapsedSeconds: 20 * 60,
          },
          { gameId: 'g2', status: 'current' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: SkipEntryInput = { gameId: 'g2', action: 'skip' };

      const useCase = createUseCase(scheduleRepo);
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      const saved = lastSavedSnapshot(scheduleRepo);
      expect(saved?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g1', 'finished'],
        ['g2', 'cancelled'],
      ]);
      // イベント終了状態(全終端)は reconstruct が INVARIANT で弾かず往復できる。
      expect(saved !== undefined && isOk(LiveSchedule.reconstruct(saved))).toBe(
        true,
      );
    });
  });

  describe('execute(action=unskip 正常系)', () => {
    it('中止(cancelled)を予定(scheduled)へ復帰し save する', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'cancelled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: SkipEntryInput = { gameId: 'g2', action: 'unskip' };

      const useCase = createUseCase(scheduleRepo);
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      expect(lastSavedSnapshot(scheduleRepo)?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g1', 'current'],
        ['g2', 'scheduled'],
      ]);
    });

    it('終端(active=0)で中止を取消すと復帰した予定が current へ昇格して save する(ensureCurrent 連動)', async () => {
      const schedule = makeSchedule({
        entries: [
          {
            gameId: 'g1',
            status: 'finished',
            actualStartTime: '2026-06-21T10:00:00.000Z',
            finalElapsedSeconds: 20 * 60,
          },
          { gameId: 'g2', status: 'cancelled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: SkipEntryInput = { gameId: 'g2', action: 'unskip' };

      const useCase = createUseCase(scheduleRepo);
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      const saved = lastSavedSnapshot(scheduleRepo);
      expect(saved?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g1', 'finished'],
        ['g2', 'current'],
      ]);
      expect(saved !== undefined && isOk(LiveSchedule.reconstruct(saved))).toBe(
        true,
      );
    });
  });

  describe('execute(NOT_FOUND/VALIDATION 系)', () => {
    it('対象 gameId が存在しなければ NOT_FOUND を返し save には触れない', async () => {
      const schedule = makeSchedule({
        entries: [{ gameId: 'g1', status: 'current' }],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: SkipEntryInput = { gameId: 'unknown', action: 'skip' };

      const useCase = createUseCase(scheduleRepo);
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('NOT_FOUND');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('入力 gameId が空文字なら VALIDATION を返し load にも到達しない(VO 境界の早期失敗)', async () => {
      const loadMock = vi.fn(
        (): Result<LiveSchedule, AppError> =>
          ok(makeSchedule({ entries: [{ gameId: 'g1', status: 'scheduled' }] })),
      );
      const scheduleRepo: LiveScheduleRepository = {
        load: loadMock,
        save: vi.fn(() => ok(undefined)),
      };
      const input: SkipEntryInput = { gameId: '', action: 'skip' };

      const useCase = createUseCase(scheduleRepo);
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('VALIDATION');
      expect(loadMock).not.toHaveBeenCalled();
    });

    it('完了(finished)からの skip は不許可遷移として VALIDATION を伝播し save には触れない', async () => {
      const schedule = makeSchedule({
        entries: [
          {
            gameId: 'g0',
            status: 'finished',
            actualStartTime: '2026-06-21T10:00:00.000Z',
          },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: SkipEntryInput = { gameId: 'g0', action: 'skip' };

      const useCase = createUseCase(scheduleRepo);
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('VALIDATION');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('中止(cancelled)以外への unskip は VALIDATION を伝播し save には触れない', async () => {
      const schedule = makeSchedule({
        entries: [{ gameId: 'g1', status: 'scheduled' }],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: SkipEntryInput = { gameId: 'g1', action: 'unskip' };

      const useCase = createUseCase(scheduleRepo);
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
      const input: SkipEntryInput = { gameId: 'g1', action: 'skip' };

      const useCase = createUseCase(scheduleRepo);
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(loadErr);
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('liveScheduleRepository.save 失敗(EXTERNAL 書込失敗)は Result.error を伝播する', async () => {
      const saveErr = appError('EXTERNAL', 'Replicant 書込失敗');
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule), err(saveErr));
      const input: SkipEntryInput = { gameId: 'g2', action: 'skip' };

      const useCase = createUseCase(scheduleRepo);
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(saveErr);
    });
  });
});
