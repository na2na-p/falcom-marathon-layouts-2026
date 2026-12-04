
import { describe, expect, it, vi } from 'vitest';


import { InsertBackupUseCase } from '@/application/insert-backup-use-case';
import { Game } from '@/domain/game/game';
import { GameCatalog } from '@/domain/game/game-catalog';
import type {
  LiveScheduleDTO,
} from '@/domain/progress/live-schedule';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isOk, ok } from '@/domain/shared/result';

type InsertBackupInput =
  Parameters<InsertBackupUseCase['execute']>[0];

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

// 検証済み Game を組み立てる最小ヘルパ。差込前条件と既定準備時間の転写のみが関心のため
// title/estimate/performers は固定値で足りる。
const makeGame = (id: string, defaultPrepSeconds: number): Game => {
  const created = Game.create({
    id,
    title: `Game ${id}`,
    estimateSeconds: 20 * 60,
    defaultPrepSeconds,
    performers: [{ id: `${id}-p1`, displayName: 'R', role: 'runner' }],
  });
  if (!isOk(created)) throw new Error('テスト前提崩れ: Game.create 失敗');
  return created.data;
};

// load のみをモックする最小 GameCatalogRepository。save は本 UseCase 未使用のため固定値。
type CatalogLoadMock = ReturnType<
  typeof vi.fn<() => Result<GameCatalog, AppError>>
>;
type MockCatalogRepository = GameCatalogRepository & {
  readonly loadMock: CatalogLoadMock;
};
const mockCatalogRepository = (
  loadResult: Result<GameCatalog, AppError>,
): MockCatalogRepository => {
  const loadMock: CatalogLoadMock = vi.fn(() => loadResult);
  return {
    load: loadMock,
    save: vi.fn(() => ok(undefined)),
    loadMock,
  };
};

// 指定 game だけを持つカタログを load する Repository モック。
const mockCatalogWith = (games: readonly Game[]): MockCatalogRepository => {
  const catalog = GameCatalog.create(games);
  if (!isOk(catalog)) throw new Error('テスト前提崩れ: GameCatalog.create 失敗');
  return mockCatalogRepository(ok(catalog.data));
};

// 差込対象 gx が既定準備時間 600 秒で取込済みの標準カタログ。
const catalogWithTarget = (): MockCatalogRepository =>
  mockCatalogWith([makeGame('gx', 600)]);

// save に最後に渡された LiveSchedule の DTO 投影を取得する(状態検証用)。
const lastSavedSnapshot = (
  repo: MockScheduleRepository,
): LiveScheduleDTO | undefined => {
  const calls = repo.saveMock.mock.calls;
  const lastCall = calls[calls.length - 1];
  return lastCall === undefined ? undefined : lastCall[0].toSnapshot();
};

const runRepository: RunRepository = {
  findByGameId: () => ok(undefined), save: () => ok(undefined),
  remove: () => ok(undefined), removeAll: () => ok(undefined),
};

describe('InsertBackupUseCase', () => {
  describe('execute(正常系)', () => {
    it('取込済み gameId を指定位置に差し込み以降が後続へずれる(既存は不変)', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const catalogRepo = catalogWithTarget();
      const input: InsertBackupInput = { gameId: 'gx', position: 1 };

      const useCase = new InsertBackupUseCase({
        runRepository,
        liveScheduleRepository: scheduleRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      expect(scheduleRepo.saveMock).toHaveBeenCalledTimes(1);
      expect(catalogRepo.loadMock).toHaveBeenCalledTimes(1);
      const saved = lastSavedSnapshot(scheduleRepo);
      expect(saved?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g1', 'current'],
        ['gx', 'scheduled'],
        ['g2', 'scheduled'],
      ]);
    });

    it('差し込んだ entry はマスタの既定準備時間を prepTimeSeconds に持つ', async () => {
      const schedule = makeSchedule({
        entries: [{ gameId: 'g1', status: 'current' }],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const catalogRepo = catalogWithTarget();
      const input: InsertBackupInput = { gameId: 'gx', position: 1 };

      const useCase = new InsertBackupUseCase({
        runRepository,
        liveScheduleRepository: scheduleRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      const saved = lastSavedSnapshot(scheduleRepo);
      const inserted = saved?.entries.find((e) => e.gameId === 'gx');
      expect(inserted?.prepTimeSeconds).toBe(600);
    });

    it('末尾(position=length)への差し込みも可能で既存順序は不変', async () => {
      const schedule = makeSchedule({
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const catalogRepo = catalogWithTarget();
      const input: InsertBackupInput = { gameId: 'gx', position: 2 };

      const useCase = new InsertBackupUseCase({
        runRepository,
        liveScheduleRepository: scheduleRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(true);
      const saved = lastSavedSnapshot(scheduleRepo);
      expect(saved?.entries.map((e) => [e.gameId, e.status])).toEqual([
        ['g1', 'current'],
        ['g2', 'scheduled'],
        ['gx', 'scheduled'],
      ]);
    });
  });

  describe('execute(NOT_FOUND/VALIDATION/CONFLICT 系)', () => {
    it('対象がマスタに取込未済なら NOT_FOUND を返し schedule.load にも触れない', async () => {
      const loadMock = vi.fn(
        (): Result<LiveSchedule, AppError> =>
          ok(makeSchedule({ entries: [{ gameId: 'g1', status: 'current' }] })),
      );
      const saveMock: ScheduleSaveMock = vi.fn(() => ok(undefined));
      const scheduleRepo: LiveScheduleRepository = {
        load: loadMock,
        save: saveMock,
      };
      const catalogRepo = mockCatalogWith([]);
      const input: InsertBackupInput = { gameId: 'gx', position: 0 };

      const useCase = new InsertBackupUseCase({
        runRepository,
        liveScheduleRepository: scheduleRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('NOT_FOUND');
      expect(loadMock).not.toHaveBeenCalled();
      expect(saveMock).not.toHaveBeenCalled();
    });

    it('入力 gameId が空文字なら VALIDATION を返し catalog 参照にも到達しない(VO 境界の早期失敗)', async () => {
      const scheduleRepo = mockScheduleRepository(
        ok(makeSchedule({ entries: [{ gameId: 'g1', status: 'current' }] })),
      );
      const catalogRepo = catalogWithTarget();
      const input: InsertBackupInput = { gameId: '', position: 0 };

      const useCase = new InsertBackupUseCase({
        runRepository,
        liveScheduleRepository: scheduleRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('VALIDATION');
      expect(catalogRepo.loadMock).not.toHaveBeenCalled();
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('差込位置が範囲外なら LiveSchedule.insertBackup の VALIDATION を伝播し save には触れない', async () => {
      const schedule = makeSchedule({
        entries: [{ gameId: 'g1', status: 'current' }],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const catalogRepo = catalogWithTarget();
      const input: InsertBackupInput = { gameId: 'gx', position: 5 };

      const useCase = new InsertBackupUseCase({
        runRepository,
        liveScheduleRepository: scheduleRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('VALIDATION');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('既に進行に存在する gameId の差し込みは CONFLICT を伝播し save には触れない', async () => {
      const schedule = makeSchedule({
        entries: [{ gameId: 'g1', status: 'current' }],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule));
      const catalogRepo = mockCatalogWith([makeGame('g1', 600)]);
      const input: InsertBackupInput = { gameId: 'g1', position: 0 };

      const useCase = new InsertBackupUseCase({
        runRepository,
        liveScheduleRepository: scheduleRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error.code).toBe('CONFLICT');
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });
  });

  describe('execute(Repository 失敗系)', () => {
    it('gameCatalogRepository.load 失敗は Result.error を伝播し schedule に触れない', async () => {
      const catalogErr = appError(
        'VALIDATION',
        '永続 GameCatalog の再構成に失敗',
      );
      const scheduleRepo = mockScheduleRepository(
        ok(makeSchedule({ entries: [{ gameId: 'g1', status: 'current' }] })),
      );
      const catalogRepo = mockCatalogRepository(err(catalogErr));
      const input: InsertBackupInput = { gameId: 'gx', position: 0 };

      const useCase = new InsertBackupUseCase({
        runRepository,
        liveScheduleRepository: scheduleRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(catalogErr);
      expect(scheduleRepo.saveMock).not.toHaveBeenCalled();
    });

    it('liveScheduleRepository.load 失敗は Result.error を伝播し save には触れない', async () => {
      const loadErr = appError('VALIDATION', '永続 LiveSchedule の再構成に失敗');
      const scheduleRepo = mockScheduleRepository(err(loadErr));
      const catalogRepo = catalogWithTarget();
      const input: InsertBackupInput = { gameId: 'gx', position: 0 };

      const useCase = new InsertBackupUseCase({
        runRepository,
        liveScheduleRepository: scheduleRepo,
        gameCatalogRepository: catalogRepo,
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
        entries: [{ gameId: 'g1', status: 'current' }],
      });
      const scheduleRepo = mockScheduleRepository(ok(schedule), err(saveErr));
      const catalogRepo = catalogWithTarget();
      // 現在(current)より前へは差し込めないため、差し込み可能な末尾(position=1)を採る。
      const input: InsertBackupInput = { gameId: 'gx', position: 1 };

      const useCase = new InsertBackupUseCase({
        runRepository,
        liveScheduleRepository: scheduleRepo,
        gameCatalogRepository: catalogRepo,
      });
      const result = await useCase.execute(input);

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(saveErr);
    });
  });
});
