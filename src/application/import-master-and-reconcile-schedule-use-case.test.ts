import { describe, expect, it, vi } from 'vitest';

import { ImportMasterAndReconcileScheduleUseCase } from '@/application/import-master-and-reconcile-schedule-use-case';
import type { MasterCatalogResult, MasterCatalogSource, SkippedRow } from '@/application/master-catalog-source';
import type { CreateGameParams } from '@/domain/game/game';
import { Game } from '@/domain/game/game';
import { GameCatalog } from '@/domain/game/game-catalog';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import { Run } from '@/domain/run/run';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isOk, ok } from '@/domain/shared/result';

// 妥当な単一走者の Game を生成する最小ヘルパ。テスト前提に集中するため id/title のみ可変。
const makeGame = (id: string, overrides: Partial<CreateGameParams> = {}): Game => {
  const created = Game.create({
    id,
    title: `Game ${id}`,
    estimateSeconds: 20 * 60,
    defaultPrepSeconds: 60,
    performers: [{ id: `${id}-p1`, displayName: 'Runner', role: 'runner' }],
    ...overrides,
  });
  if (!isOk(created)) throw new Error('テスト前提崩れ: Game.create 失敗');
  return created.data;
};

// 検証済み Game 群から GameCatalog を組み立てる(前提が崩れたら即停止)。
const makeCatalog = (games: readonly Game[]): GameCatalog => {
  const created = GameCatalog.create(games);
  if (!isOk(created)) throw new Error('テスト前提崩れ: GameCatalog.create 失敗');
  return created.data;
};

// Mock gateway: 与えられた Result を Promise で返すだけの最小実装(I/O は試験対象外)。
const mockGateway = (
  result: Result<MasterCatalogResult, AppError>,
): MasterCatalogSource => ({
  fetchMaster: vi.fn(() => Promise.resolve(result)),
});

// Mock repository: load 戻り値と save 観察を担う最小実装。save 引数は vi.fn の mock.calls から
// 型付きで取得し破壊的代入を避ける。
type SaveMock = ReturnType<
  typeof vi.fn<(catalog: GameCatalog) => Result<void, AppError>>
>;
type MockRepository = GameCatalogRepository & {
  readonly saveMock: SaveMock;
};
const mockRepository = (
  loadResult: Result<GameCatalog, AppError>,
  saveResult: Result<void, AppError> = ok(undefined),
): MockRepository => {
  const saveMock: SaveMock = vi.fn(() => saveResult);
  return {
    load: () => loadResult,
    save: saveMock,
    saveMock,
  };
};

// saveMock 呼出から最後に渡された GameCatalog を取り出すヘルパ。
const lastSavedCatalog = (repo: MockRepository): GameCatalog | undefined => {
  const calls = repo.saveMock.mock.calls;
  return calls[calls.length - 1]?.[0];
};

const emptySchedule = LiveSchedule.create({ entries: [] });
if (!isOk(emptySchedule)) throw new Error('schedule');
const liveScheduleRepository: LiveScheduleRepository = {
  load: (): Result<LiveSchedule, AppError> => emptySchedule,
  save: (): Result<void, AppError> => ok(undefined),
};

const runRepository: RunRepository = {
  findByGameId: () => ok(undefined), save: () => ok(undefined),
  remove: () => ok(undefined), removeAll: () => ok(undefined),
};

describe('ImportMasterAndReconcileScheduleUseCase', () => {
  describe('execute(diff)', () => {
    it('シートから消えた未開始予定を中止し、進行済みと参照中のゲームを保持する', async () => {
      const games = ['finished', 'current', 'removed', 'inserted', 'pool', 'kept'].map((id) => makeGame(id));
      const schedule = LiveSchedule.create({ entries: [
        { gameId: 'finished', status: 'finished', prepTimeSeconds: 60, actualStartTime: '2026-06-21T01:00:00.000Z' },
        { gameId: 'current', status: 'current', prepTimeSeconds: 60 },
        { gameId: 'removed', status: 'scheduled', prepTimeSeconds: 60 },
        { gameId: 'inserted', status: 'scheduled', prepTimeSeconds: 60, isBackup: true },
        { gameId: 'kept', status: 'scheduled', prepTimeSeconds: 60 },
      ] });
      if (!isOk(schedule)) throw new Error('schedule');
      const saveSchedule = vi.fn<(value: LiveSchedule) => Result<void, AppError>>(() => ok(undefined));
      const repository = mockRepository(ok(makeCatalog(games)));
      const gateway = mockGateway(ok({ games: [makeGame('kept')],
        skipped: [], skippedGameIds: [], warnings: [], scheduledTimings: [],
        backupGameIds: [], scheduleEnding: null,
      }));
      const useCase = new ImportMasterAndReconcileScheduleUseCase({
        scheduleEndingStore: { save: (): void => undefined },
        gateway,
        repository,
        runRepository,
        liveScheduleRepository: { load: (): Result<LiveSchedule, AppError> => schedule, save: saveSchedule },
      });

      const result = await useCase.execute('diff');

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.removedTitles).toEqual(['Game removed', 'Game inserted']);
      expect(saveSchedule.mock.calls[0]?.[0].toSnapshot().entries.map((entry) => entry.status))
        .toEqual(['finished', 'current', 'cancelled', 'cancelled', 'scheduled']);
      expect(lastSavedCatalog(repository)?.toSnapshot().games.map((item) => item.id))
        .toEqual(['finished', 'current', 'removed', 'inserted', 'kept']);
    });

    it('枠継続中と中止済みはシートから消えても変更しない', async () => {
      const closing = makeGame('closing');
      const cancelled = makeGame('cancelled');
      const schedule = LiveSchedule.create({ entries: [
        { gameId: 'closing', status: 'closing', prepTimeSeconds: 60, actualStartTime: '2026-06-21T01:00:00.000Z' },
        { gameId: 'cancelled', status: 'cancelled', prepTimeSeconds: 60 },
      ] });
      if (!isOk(schedule)) throw new Error('schedule');
      const save = vi.fn<(value: LiveSchedule) => Result<void, AppError>>(() => ok(undefined));
      const repository = mockRepository(ok(makeCatalog([closing, cancelled])));
      const gateway = mockGateway(ok({ games: [],
        skipped: [], skippedGameIds: [], warnings: [], scheduledTimings: [],
        backupGameIds: [], scheduleEnding: null,
      }));
      const useCase = new ImportMasterAndReconcileScheduleUseCase({
        scheduleEndingStore: { save: (): void => undefined },
        gateway,
        repository,
        runRepository,
        liveScheduleRepository: { load: (): Result<LiveSchedule, AppError> => schedule, save },
      });

      const result = await useCase.execute('diff');

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.removedTitles).toEqual([]);
      expect(save.mock.calls[0]?.[0].toSnapshot()).toEqual(schedule.data.toSnapshot());
      expect(lastSavedCatalog(repository)?.toSnapshot().games.map((item) => item.id))
        .toEqual(['closing', 'cancelled']);
    });

    it('既存カタログへ差分マージし importedCount と breakdown を返す(updated + added の振り分け)', async () => {
      const existingG1 = makeGame('g1', { title: '旧 g1' });
      const repo = mockRepository(ok(makeCatalog([existingG1])));
      const updatedG1 = makeGame('g1', { title: '新 g1' });
      const newG2 = makeGame('g2');
      const gateway = mockGateway(ok({ games: [updatedG1, newG2],
        skipped: [], skippedGameIds: [], warnings: [], scheduledTimings: [],
        backupGameIds: [], scheduleEnding: null,
      }));

      const useCase = new ImportMasterAndReconcileScheduleUseCase({
        scheduleEndingStore: { save: (): void => undefined },
        gateway, repository: repo, liveScheduleRepository, runRepository,
      });
      const result = await useCase.execute('diff');

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.importedCount).toBe(2);
      expect(result.data.removedTitles).toEqual([]);
      // g1 は既存と内容差分あり = updated 1 件、g2 は GameId 未知 = added 1 件、skipped はゼロ
      expect(result.data.breakdown).toEqual({ added: 1, updated: 1, skipped: 0 });
      expect(result.data.warnings).toEqual([]);

      // save は mergeDelta 後のカタログで呼ばれる(g1 更新・g2 追加で 2 件)
      expect(repo.saveMock).toHaveBeenCalledTimes(1);
      const saved = lastSavedCatalog(repo);
      expect(saved).toBeDefined();
      if (!saved) return;
      expect(saved.toSnapshot().games).toHaveLength(2);
      expect(saved.findById(updatedG1.id)?.toSnapshot().title).toBe('新 g1');
    });

    it('未初期化(空カタログ)に対する初回 diff 取込では breakdown.added に全件積まれる', async () => {
      const repo = mockRepository(ok(makeCatalog([])));
      const gateway = mockGateway(
        ok({ games: [makeGame('g1'), makeGame('g2')],
          skipped: [], skippedGameIds: [], warnings: [], scheduledTimings: [],
          backupGameIds: [], scheduleEnding: null,
        }),
      );

      const useCase = new ImportMasterAndReconcileScheduleUseCase({
        scheduleEndingStore: { save: (): void => undefined },
        gateway, repository: repo, liveScheduleRepository, runRepository,
      });
      const result = await useCase.execute('diff');

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.importedCount).toBe(2);
      expect(result.data.breakdown).toEqual({ added: 2, updated: 0, skipped: 0 });
      expect(lastSavedCatalog(repo)?.toSnapshot().games).toHaveLength(2);
    });

    it('既存と内容同一の Game は breakdown.skipped に積まれる(再取込で差分のない行を区別する)', async () => {
      // 同一 GameId かつ同一内容なら skipped 扱い (運用上のノイズ分離)。
      const existing = makeGame('g1', { title: '同一 g1' });
      const repo = mockRepository(ok(makeCatalog([existing])));
      // create で同パラメータから生成した Game は VO/Entity 構造が等しいため内容同値となる。
      const incoming = makeGame('g1', { title: '同一 g1' });
      const gateway = mockGateway(
        ok({ games: [incoming],
          skipped: [], skippedGameIds: [], warnings: [], scheduledTimings: [],
          backupGameIds: [], scheduleEnding: null,
        }),
      );

      const useCase = new ImportMasterAndReconcileScheduleUseCase({
        scheduleEndingStore: { save: (): void => undefined },
        gateway, repository: repo, liveScheduleRepository, runRepository,
      });
      const result = await useCase.execute('diff');

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.breakdown).toEqual({ added: 0, updated: 0, skipped: 1 });
    });

    it('skipped 行は warnings に SkippedRow オブジェクト配列としてそのまま渡される', async () => {
      // 整形は ack 境界を越えた表示層 (dashboard) に閉じる。rowNumber/title/reason を構造化したまま運ぶ。
      const skipped: readonly SkippedRow[] = [
        { rowNumber: 14, title: 'Broken Game', reason: 'EST が空' },
        { rowNumber: 22, title: 'Another', reason: 'PerformerRole 不明' },
      ];
      const repo = mockRepository(ok(makeCatalog([])));
      const gateway = mockGateway(ok({
        games: [makeGame('g1')], skipped, skippedGameIds: [], warnings: [],
        scheduledTimings: [], backupGameIds: [], scheduleEnding: null,
      }));

      const useCase = new ImportMasterAndReconcileScheduleUseCase({
        scheduleEndingStore: { save: (): void => undefined },
        gateway, repository: repo, liveScheduleRepository, runRepository,
      });
      const result = await useCase.execute('diff');

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.warnings).toEqual(skipped);
    });
  });

  describe('execute(replace)', () => {
    it('既存カタログを破棄し取得実体で全置換する(全件 added・updated/skipped は 0)', async () => {
      const oldG1 = makeGame('g1', { title: '旧 g1' });
      const oldG4 = makeGame('g4');
      const repo = mockRepository(ok(makeCatalog([oldG1, oldG4])));
      const newG2 = makeGame('g2');
      const newG3 = makeGame('g3');
      const gateway = mockGateway(ok({ games: [newG2, newG3],
        skipped: [], skippedGameIds: [], warnings: [], scheduledTimings: [],
        backupGameIds: [], scheduleEnding: null,
      }));

      const useCase = new ImportMasterAndReconcileScheduleUseCase({
        scheduleEndingStore: { save: (): void => undefined },
        gateway, repository: repo, liveScheduleRepository, runRepository,
      });
      const result = await useCase.execute('replace');

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.importedCount).toBe(2);
      expect(result.data.removedTitles).toEqual([]);
      // 全置換は履歴を持たない運用上のリセットのため取込全件を added 扱いに揃える。
      expect(result.data.breakdown).toEqual({ added: 2, updated: 0, skipped: 0 });

      const saved = lastSavedCatalog(repo);
      expect(saved).toBeDefined();
      if (!saved) return;
      // 旧データ(g1/g4)は破棄され、新データ(g2/g3)のみが残る
      expect(saved.findById(oldG1.id)).toBeUndefined();
      expect(saved.findById(oldG4.id)).toBeUndefined();
      expect(saved.findById(newG2.id)).toBeDefined();
      expect(saved.findById(newG3.id)).toBeDefined();
    });

    it('replace は既存と内容が同じ Game でも全件 added に積まれる(diff と意味が分かれる)', async () => {
      // 同一 GameId・同一内容でも replace モードでは差分比較せず added 扱いになることを固定化する。
      const same = makeGame('g1', { title: '同一 g1' });
      const repo = mockRepository(ok(makeCatalog([same])));
      const incoming = makeGame('g1', { title: '同一 g1' });
      const gateway = mockGateway(
        ok({ games: [incoming],
          skipped: [], skippedGameIds: [], warnings: [], scheduledTimings: [],
          backupGameIds: [], scheduleEnding: null,
        }),
      );

      const useCase = new ImportMasterAndReconcileScheduleUseCase({
        scheduleEndingStore: { save: (): void => undefined },
        gateway, repository: repo, liveScheduleRepository, runRepository,
      });
      const result = await useCase.execute('replace');

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.breakdown).toEqual({ added: 1, updated: 0, skipped: 0 });
    });
  });

  describe('execute(種別振り分け)', () => {
    it('gateway.backupGameIds に含まれる GameId は backupCount に・残りは scheduleCount に振り分ける', async () => {
      // Game 集約は backup 関心を持たないため、gateway から渡される backupGameIds を権威ソースとする。
      const repo = mockRepository(ok(makeCatalog([])));
      const scheduleGame = makeGame('s1');
      const backupGame = makeGame('b1');
      const gateway = mockGateway(
        ok({
          games: [scheduleGame, backupGame],
          skipped: [],
          skippedGameIds: [],
          warnings: [],
          scheduledTimings: [],
          backupGameIds: [backupGame.id], scheduleEnding: null,
        }),
      );

      const useCase = new ImportMasterAndReconcileScheduleUseCase({
        scheduleEndingStore: { save: (): void => undefined },
        gateway, repository: repo, liveScheduleRepository, runRepository,
      });
      const result = await useCase.execute('replace');

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.importedCount).toBe(2);
      expect(result.data.scheduleCount).toBe(1);
      expect(result.data.backupCount).toBe(1);
    });

    it('取込だけで予定時刻と予備分類を反映し現在枠の未開始計測を生成する', async () => {
      const game = makeGame('g1');
      const backup = makeGame('b1');
      const loadCatalog = vi.fn(() => ok(makeCatalog([])));
      const repository: GameCatalogRepository = {
        load: loadCatalog,
        save: (catalog) => { loadCatalog.mockReturnValue(ok(catalog)); return ok(undefined); },
      };
      const loadSchedule = vi.fn(() => LiveSchedule.create({ entries: [] }));
      const scheduleRepository: LiveScheduleRepository = {
        load: loadSchedule,
        save: (schedule) => { loadSchedule.mockReturnValue(ok(schedule)); return ok(undefined); },
      };
      const saveRun = vi.fn<(run: Run) => Result<void, AppError>>(() => ok(undefined));
      const gateway = mockGateway(ok({
        games: [backup, game], skipped: [], skippedGameIds: [], warnings: [],
        scheduledTimings: [{ gameId: game.id, scheduledTime: '2026-06-23T04:00:00.000Z' }],
        backupGameIds: [backup.id], scheduleEnding: null,
      }));
      const useCase = new ImportMasterAndReconcileScheduleUseCase({
        scheduleEndingStore: { save: (): void => undefined },
        gateway, repository, liveScheduleRepository: scheduleRepository,
        runRepository: { findByGameId: (): ReturnType<RunRepository['findByGameId']> => ok(undefined), save: saveRun,
          remove: (): Result<void, AppError> => ok(undefined),
          removeAll: (): Result<void, AppError> => ok(undefined) },
      });
      expect(isOk(await useCase.execute('diff'))).toBe(true);
      const loaded = scheduleRepository.load();
      if (!isOk(loaded)) throw new Error('再読込失敗');
      expect(loaded.data.toSnapshot().entries).toEqual([{
        gameId: 'g1', status: 'current', prepTimeSeconds: 60,
        scheduledStartTime: '2026-06-23T04:00:00.000Z',
      }]);
      expect(saveRun.mock.calls[0]?.[0].toSnapshot()).toMatchObject({
        gameId: 'g1', runnerStates: [{ performerId: 'g1-p1', status: 'notStarted' }],
      });
    });
  });

  describe('execute(失敗ケース)', () => {
    it('gateway 接続断(EXTERNAL)はそのまま伝播し repository.save は呼ばれない', async () => {
      const repo = mockRepository(ok(makeCatalog([makeGame('g1')])));
      const externalErr = appError(
        'EXTERNAL',
        'マスタtab に接続できませんでした。直近データを保持します。',
      );
      const gateway = mockGateway(err(externalErr));

      const useCase = new ImportMasterAndReconcileScheduleUseCase({
        scheduleEndingStore: { save: (): void => undefined },
        gateway, repository: repo, liveScheduleRepository, runRepository,
      });
      const result = await useCase.execute('diff');

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(externalErr);
      // 直近 Replicant 状態維持のため save には触れない
      expect(repo.saveMock).not.toHaveBeenCalled();
      expect(lastSavedCatalog(repo)).toBeUndefined();
    });

    it('repository.load 失敗(永続データ破損等)は Result.error を伝播し save は呼ばれない', async () => {
      const loadErr = appError('VALIDATION', '永続カタログの再構成に失敗');
      const repo = mockRepository(err(loadErr));
      const gateway = mockGateway(ok({ games: [makeGame('g1')],
        skipped: [], skippedGameIds: [], warnings: [], scheduledTimings: [],
        backupGameIds: [], scheduleEnding: null,
      }));

      const useCase = new ImportMasterAndReconcileScheduleUseCase({
        scheduleEndingStore: { save: (): void => undefined },
        gateway, repository: repo, liveScheduleRepository, runRepository,
      });
      const result = await useCase.execute('diff');

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(loadErr);
      expect(repo.saveMock).not.toHaveBeenCalled();
    });

    it('repository.save 失敗(EXTERNAL 書込失敗)は Result.error を伝播する', async () => {
      const saveErr = appError('EXTERNAL', 'Replicant 書込失敗');
      const repo = mockRepository(ok(makeCatalog([])), err(saveErr));
      const gateway = mockGateway(ok({ games: [makeGame('g1')],
        skipped: [], skippedGameIds: [], warnings: [], scheduledTimings: [],
        backupGameIds: [], scheduleEnding: null,
      }));

      const useCase = new ImportMasterAndReconcileScheduleUseCase({
        scheduleEndingStore: { save: (): void => undefined },
        gateway, repository: repo, liveScheduleRepository, runRepository,
      });
      const result = await useCase.execute('replace');

      expect(isOk(result)).toBe(false);
      if (isOk(result)) return;
      expect(result.error).toBe(saveErr);
    });
  });
});

it.each(['diff', 'replace'] as const)('%s取込でエンディングを保存し、次の取込で解除する', async (mode) => {
  const ending = { title: 'エンディング', prepTimeSeconds: 600, estimateSeconds: 600, scheduledTime: undefined };
  const save = vi.fn();
  const fetched = { games: [], skipped: [], skippedGameIds: [], warnings: [],
    scheduledTimings: [], backupGameIds: [] };
  const gateway: MasterCatalogSource = { fetchMaster: vi.fn<MasterCatalogSource['fetchMaster']>()
    .mockResolvedValueOnce(ok({ ...fetched, scheduleEnding: ending }))
    .mockResolvedValueOnce(ok({ ...fetched, scheduleEnding: null })),
  };
  const useCase = new ImportMasterAndReconcileScheduleUseCase({
    gateway, repository: mockRepository(ok(makeCatalog([]))), liveScheduleRepository, runRepository,
    scheduleEndingStore: { save },
  });
  expect((await useCase.execute(mode)).success).toBe(true);
  expect(save).toHaveBeenLastCalledWith(ending);
  expect((await useCase.execute(mode)).success).toBe(true);
  expect(save).toHaveBeenLastCalledWith(null);
});

it('走行中と同じゲームの全置換取込は古いアンカーを破棄し全走者を未開始にする', async () => {
  const oldSchedule = LiveSchedule.create({ entries: [{ gameId: 'g1', status: 'current' }] });
  const oldRun = Run.reconstruct({
    gameId: 'g1', anchor: { actualStartTime: '2026-06-21T12:00:00.000Z' }, correctionOffsetSeconds: 0,
    runnerStates: [{ performerId: 'g1-p1', status: 'running', pausedAccumulationSeconds: 0 }],
  });
  if (!isOk(oldSchedule) || !isOk(oldRun)) throw new Error('テスト前提崩れ');
  // eslint-disable-next-line functional/prefer-immutable-types -- Repository の保存と全消去を同じストアで観測するため
  const state: { schedule: LiveSchedule; run: Run | undefined } = { schedule: oldSchedule.data, run: oldRun.data };
  const scheduleRepo: LiveScheduleRepository = {
    load: () => ok(state.schedule),
    save: (schedule) => {
      // eslint-disable-next-line functional/immutable-data -- 保存後の再読込を同じストアへ向けるため
      state.schedule = schedule;
      return ok(undefined);
    },
  };
  const saveRun = vi.fn<RunRepository['save']>((run) => {
    // eslint-disable-next-line functional/immutable-data -- 保存後の再読込を同じストアへ向けるため
    state.run = run;
    return ok(undefined);
  });
  const removeAll = vi.fn<RunRepository['removeAll']>(() => {
    // eslint-disable-next-line functional/immutable-data -- 全消去が呼ばれなければ古い Run を返すため
    state.run = undefined;
    return ok(undefined);
  });
  const runRepo: RunRepository = {
    findByGameId: () => ok(state.run), save: saveRun, remove: () => ok(undefined), removeAll,
  };
  const useCase = new ImportMasterAndReconcileScheduleUseCase({
    scheduleEndingStore: { save: (): void => undefined },
    gateway: mockGateway(ok({
      games: [makeGame('g1')], skipped: [], skippedGameIds: [], warnings: [],
      scheduledTimings: [{ gameId: 'g1', scheduledTime: '2026-06-21T14:00:00.000Z' }],
      backupGameIds: [], scheduleEnding: null,
    })),
    repository: mockRepository(ok(makeCatalog([makeGame('g1')]))),
    liveScheduleRepository: scheduleRepo, runRepository: runRepo,
  });
  expect(isOk(await useCase.execute('replace'))).toBe(true);
  expect(removeAll).toHaveBeenCalledTimes(1);
  expect(saveRun).toHaveBeenCalledTimes(1);
  expect(state.run?.toSnapshot()).toEqual({
    gameId: 'g1', correctionOffsetSeconds: 0,
    runnerStates: [{ performerId: 'g1-p1', status: 'notStarted', pausedAccumulationSeconds: 0 }],
  });
});
