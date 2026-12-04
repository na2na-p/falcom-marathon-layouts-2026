
import { describe, expect, it, vi } from 'vitest';


import { OverridePrepTimeUseCase } from '@/application/override-prep-time-use-case';
import type {
  LiveScheduleDTO,
} from '@/domain/progress/live-schedule';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isOk, ok } from '@/domain/shared/result';

type OverridePrepTimeInput =
  Parameters<OverridePrepTimeUseCase['execute']>[0];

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

describe('OverridePrepTimeUseCase', () => {
  describe('execute(正常系)', () => {
    it('準備時間の手動上書きを overridePrepTime フィールドに反映して save する', () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: OverridePrepTimeInput = {
        gameId: 'g2',
        prepTimeSeconds: 300,
      };

      const useCase = new OverridePrepTimeUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      return useCase.execute(input).then((result) => {
        expect(isOk(result)).toBe(true);
        expect(scheduleRepo.saveMock).toHaveBeenCalledTimes(1);
        const saved = lastSavedSnapshot(scheduleRepo);
        const targetEntry = saved?.entries.find((e) => e.gameId === 'g2');
        expect(targetEntry?.overridePrepTimeSeconds).toBe(300);
        // prepTime(既定/計算値)は触らない(override マーカーだけを差し替える責務)。
        expect(targetEntry?.prepTimeSeconds).toBeUndefined();
      });
    });

    it('負値(前倒し)の準備時間も上書きできる(符号付き整数秒)', async () => {
      const schedule = makeSchedule({
        entries: [{ gameId: 'g1', status: 'scheduled' }],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: OverridePrepTimeInput = {
        gameId: 'g1',
        prepTimeSeconds: -120,
      };

      const useCase = new OverridePrepTimeUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      const targetEntry = lastSavedSnapshot(scheduleRepo)?.entries.find(
        (e) => e.gameId === 'g1',
      );
      expect(targetEntry?.overridePrepTimeSeconds).toBe(-120);
    });
  });

  describe('execute(NOT_FOUND/VALIDATION 系)', () => {
    it('対象 gameId が存在しなければ NOT_FOUND を返し save には触れない', async () => {
      const schedule = makeSchedule({
        entries: [{ gameId: 'g1', status: 'current' }],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: OverridePrepTimeInput = {
        gameId: 'unknown',
        prepTimeSeconds: 300,
      };

      const useCase = new OverridePrepTimeUseCase({
        liveScheduleRepository: scheduleRepo,
      });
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
      const input: OverridePrepTimeInput = {
        gameId: '',
        prepTimeSeconds: 300,
      };

      const useCase = new OverridePrepTimeUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('VALIDATION');
      expect(loadMock).not.toHaveBeenCalled();
    });

    it('非整数秒(PrepTime 不変条件違反)は LiveSchedule.overridePrepTime の VALIDATION を伝播し save には触れない', async () => {
      const schedule = makeSchedule({
        entries: [{ gameId: 'g1', status: 'scheduled' }],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: OverridePrepTimeInput = {
        gameId: 'g1',
        prepTimeSeconds: 1.5,
      };

      const useCase = new OverridePrepTimeUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('VALIDATION');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('prepTimeSeconds が undefined は上書き解除として clearOverridePrepTime を呼び snapshot から override が消える', async () => {
      // 既に override が設定された状態を仕込み、UseCase 経由で解除されることを検証する。
      const schedule = makeSchedule({
        entries: [
          {
            gameId: 'g1',
            status: 'scheduled',
            prepTimeSeconds: 60,
            overridePrepTimeSeconds: 300,
          },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: OverridePrepTimeInput = { gameId: 'g1' };

      const useCase = new OverridePrepTimeUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      expect(scheduleRepo.saveMock).toHaveBeenCalledTimes(1);
      const targetEntry = lastSavedSnapshot(scheduleRepo)?.entries.find(
        (e) => e.gameId === 'g1',
      );
      expect(targetEntry?.overridePrepTimeSeconds).toBeUndefined();
      // 解除では prepTime 等の他フィールドは維持される。
      expect(targetEntry?.prepTimeSeconds).toBe(60);
    });

    it('prepTimeSeconds が undefined で対象不在なら clearOverridePrepTime の NOT_FOUND を伝播し save には触れない', async () => {
      const schedule = makeSchedule({
        entries: [{ gameId: 'g1', status: 'scheduled' }],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: OverridePrepTimeInput = { gameId: 'unknown' };

      const useCase = new OverridePrepTimeUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('NOT_FOUND');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });
  });

  describe('execute(Repository 失敗系)', () => {
    it('liveScheduleRepository.load 失敗は Result.error を伝播し save には触れない', async () => {
      const loadErr = appError('VALIDATION', '永続 LiveSchedule の再構成に失敗');
      const scheduleRepo = mockScheduleRepository(err(loadErr));
      const input: OverridePrepTimeInput = {
        gameId: 'g1',
        prepTimeSeconds: 300,
      };

      const useCase = new OverridePrepTimeUseCase({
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
      const schedule = makeSchedule({
        entries: [{ gameId: 'g1', status: 'scheduled' }],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule), err(saveErr));
      const input: OverridePrepTimeInput = {
        gameId: 'g1',
        prepTimeSeconds: 300,
      };

      const useCase = new OverridePrepTimeUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(saveErr);
    });
  });
});
