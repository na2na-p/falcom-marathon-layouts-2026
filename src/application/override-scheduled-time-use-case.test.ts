
import { describe, expect, it, vi } from 'vitest';


import { OverrideScheduledTimeUseCase } from '@/application/override-scheduled-time-use-case';
import type {
  LiveScheduleDTO,
} from '@/domain/progress/live-schedule';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isOk, ok } from '@/domain/shared/result';

type OverrideScheduledTimeInput =
  Parameters<OverrideScheduledTimeUseCase['execute']>[0];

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

describe('OverrideScheduledTimeUseCase', () => {
  describe('execute(正常系)', () => {
    it('開始予定時刻を override マーカーのみで上書きし save する(マーカー単存・元値不変)', async () => {
      // prep 側と対称: override 設定はマーカーのみ。Calculator は effective = override ?? 既定値で seed を選択する。
      const iso = '2026-06-21T12:00:00+09:00';
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: OverrideScheduledTimeInput = {
        gameId: 'g2',
        scheduledStartTime: iso,
      };

      const useCase = new OverrideScheduledTimeUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      expect(scheduleRepo.saveMock).toHaveBeenCalledTimes(1);
      const saved = lastSavedSnapshot(scheduleRepo);
      const targetEntry = saved?.entries.find((e) => e.gameId === 'g2');
      // マーカーだけが立つ(scheduledStartTime は元の undefined のまま不変)。
      expect(targetEntry?.overrideScheduledTime).toBe(iso);
      expect(targetEntry?.scheduledStartTime).toBeUndefined();
    });

    it('現在(current)エントリも override マーカーのみで上書き可能(計測中ガードは本 UseCase の対象外)', async () => {
      const iso = '2026-06-21T13:00:00+09:00';
      const schedule = makeSchedule({
        entries: [{ gameId: 'g1', status: 'current' }],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: OverrideScheduledTimeInput = {
        gameId: 'g1',
        scheduledStartTime: iso,
      };

      const useCase = new OverrideScheduledTimeUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      const targetEntry = lastSavedSnapshot(scheduleRepo)?.entries.find(
        (e) => e.gameId === 'g1',
      );
      expect(targetEntry?.overrideScheduledTime).toBe(iso);
      expect(targetEntry?.scheduledStartTime).toBeUndefined();
    });
  });

  describe('execute(NOT_FOUND/VALIDATION 系)', () => {
    it('対象 gameId が存在しなければ NOT_FOUND を返し save には触れない', async () => {
      const iso = '2026-06-21T12:00:00+09:00';
      const schedule = makeSchedule({
        entries: [{ gameId: 'g1', status: 'current' }],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: OverrideScheduledTimeInput = {
        gameId: 'unknown',
        scheduledStartTime: iso,
      };

      const useCase = new OverrideScheduledTimeUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('NOT_FOUND');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('入力 gameId が空文字なら VALIDATION を返し load にも到達しない(VO 境界の早期失敗)', async () => {
      const iso = '2026-06-21T12:00:00+09:00';
      const loadMock = vi.fn(
        (): Result<LiveSchedule, AppError> =>
          ok(makeSchedule({ entries: [{ gameId: 'g1', status: 'scheduled' }] })),
      );
      const scheduleRepo: LiveScheduleRepository = {
        load: loadMock,
        save: vi.fn(() => ok(undefined)),
      };
      const input: OverrideScheduledTimeInput = {
        gameId: '',
        scheduledStartTime: iso,
      };

      const useCase = new OverrideScheduledTimeUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('VALIDATION');
      expect(loadMock).not.toHaveBeenCalled();
    });

    it('scheduledStartTime が undefined は上書き解除として clearOverride を呼び snapshot から override が消える', async () => {
      // 既に override が設定された状態を仕込み、UseCase 経由で解除されることを検証する。
      const iso = '2026-06-21T12:00:00+09:00';
      const schedule = makeSchedule({
        entries: [
          {
            gameId: 'g1',
            status: 'scheduled',
            scheduledStartTime: iso,
            overrideScheduledTime: iso,
          },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: OverrideScheduledTimeInput = { gameId: 'g1' };

      const useCase = new OverrideScheduledTimeUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      expect(scheduleRepo.saveMock).toHaveBeenCalledTimes(1);
      const targetEntry = lastSavedSnapshot(scheduleRepo)?.entries.find(
        (e) => e.gameId === 'g1',
      );
      expect(targetEntry?.overrideScheduledTime).toBeUndefined();
      // 解除では他フィールド(scheduledStartTime 等)は維持される。
      expect(targetEntry?.scheduledStartTime).toBe(iso);
    });

    it('scheduledStartTime が undefined で対象不在なら clearOverride の NOT_FOUND を伝播し save には触れない', async () => {
      const schedule = makeSchedule({
        entries: [{ gameId: 'g1', status: 'scheduled' }],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: OverrideScheduledTimeInput = { gameId: 'unknown' };

      const useCase = new OverrideScheduledTimeUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('NOT_FOUND');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('解釈不能な ISO 文字列なら LiveSchedule.overrideScheduledTime の VALIDATION を伝播し save には触れない', async () => {
      const schedule = makeSchedule({
        entries: [{ gameId: 'g1', status: 'scheduled' }],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const input: OverrideScheduledTimeInput = {
        gameId: 'g1',
        scheduledStartTime: 'not-a-valid-iso',
      };

      const useCase = new OverrideScheduledTimeUseCase({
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
      const input: OverrideScheduledTimeInput = {
        gameId: 'g1',
        scheduledStartTime: '2026-06-21T12:00:00+09:00',
      };

      const useCase = new OverrideScheduledTimeUseCase({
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
      const input: OverrideScheduledTimeInput = {
        gameId: 'g1',
        scheduledStartTime: '2026-06-21T12:00:00+09:00',
      };

      const useCase = new OverrideScheduledTimeUseCase({
        liveScheduleRepository: scheduleRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(saveErr);
    });
  });
});
