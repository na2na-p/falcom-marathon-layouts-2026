import { describe, expect, it } from 'vitest';

import { ImportMasterAndReconcileScheduleUseCase } from '@/application/import-master-and-reconcile-schedule-use-case';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import { GameCatalog } from '@/domain/game/game-catalog';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isOk, ok } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { createMasterCatalogGateway } from '@/infrastructure/master-catalog/google-sheets-master-catalog-gateway';
import type {
  RetryConfig,
  SheetMatrix,
} from '@/infrastructure/master-catalog/master-catalog-gateway';
import { parseMasterRows } from '@/infrastructure/master-catalog/parse-master-rows';

// 実マスタ tab の列構成を再現する(列順を本番と一致させる)。種別を 15 列目に置く。
const HEADER_ROW: readonly string[] = [
  '',
  '',
  'Url',
  '時間(JST)',
  'ゲームタイトル(日本語用)',
  'カテゴリ',
  '走者',
  '解説者',
  'RTA\n経験',
  '予定時間',
  '準備時間',
  '機種',
  'Game title',
  'bid\nwar',
  '種別',
];

// 種別を埋めない schedule 行は実シートで trailing 空セルが省略されることがある。
// その省略形を再現するため kind 未指定時は意図的に末尾を切り詰める。
const scheduleRow = (cells: {
  readonly title: string;
  readonly category: string;
  readonly runner: string;
  readonly est: string;
  readonly prep: string;
  readonly console: string;
}): readonly string[] => [
  '',
  '',
  '',
  '',
  cells.title,
  cells.category,
  cells.runner,
  '',
  '',
  cells.est,
  cells.prep,
  cells.console,
  // Game title / bid war / 種別 を省略(実シートの trailing 切詰挙動を再現)。row.length=12。
];

// 種別="バックアップ" 行は idx 14 にセルがあるため切り詰められず row.length=15。
const backupRow = (cells: {
  readonly title: string;
  readonly category: string;
  readonly runner: string;
  readonly est: string;
  readonly prep: string;
  readonly console: string;
}): readonly string[] => [
  '',
  '',
  '',
  '',
  cells.title,
  cells.category,
  cells.runner,
  '',
  '',
  cells.est,
  cells.prep,
  cells.console,
  '',
  '',
  'バックアップ',
];

// 実マスタ R21-R23 相当(Ys IX / Cold Steel II / Cold Steel IV)を含む sheet を組み立てる。
// R2-R20 を 1 件代表させ schedule 行(trailing 省略)、R21-R23 を 3 件 backup 行で配置する。
const buildRealSheetEquivalent = (): SheetMatrix => [
  HEADER_ROW,
  scheduleRow({
    title: 'Schedule Game 1',
    category: 'Any%',
    runner: 'Runner1',
    est: '0:30:00',
    prep: '0:05:00',
    console: 'PC',
  }),
  backupRow({
    title: 'Ys IX: Monstrum Nox',
    category: 'Any%',
    runner: 'BackupRunner1',
    est: '0:30:00',
    prep: '0:05:00',
    console: 'PC',
  }),
  backupRow({
    title: 'The Legend of Heroes: Trails of Cold Steel II',
    category: 'Any%',
    runner: 'BackupRunner2',
    est: '0:30:00',
    prep: '0:05:00',
    console: 'PC',
  }),
  backupRow({
    title: 'The Legend of Heroes: Trails of Cold Steel IV',
    category: 'Any%',
    runner: 'BackupRunner3',
    est: '0:30:00',
    prep: '0:05:00',
    console: 'PC',
  }),
];

// 揮発インメモリ Repository。chain 全体を実コードで通すため Replicant を介さず Result を即返す。
// load → save → 後続の load で最新値を返す必要があり、ref オブジェクトの current を都度差し替える
// (配列 push 等は使わず、ref.current への単純差し替えのみで mutation 範囲を局所化する)。
const createInMemoryRepos = (): {
  readonly catalog: GameCatalogRepository;
  readonly schedule: LiveScheduleRepository;
  readonly getCatalog: () => GameCatalog;
  readonly getSchedule: () => LiveSchedule;
} => {
  const initialCatalog = GameCatalog.create([]);
  if (!isOk(initialCatalog)) throw new Error('テスト前提崩れ: GameCatalog.create');
  const initialSchedule = LiveSchedule.create({ entries: [] });
  if (!isOk(initialSchedule)) throw new Error('テスト前提崩れ: LiveSchedule.create');

  const catalogRef: MutableRef<GameCatalog> = { current: initialCatalog.data };
  const scheduleRef: MutableRef<LiveSchedule> = {
    current: initialSchedule.data,
  };

  const catalog: GameCatalogRepository = {
    load: () => ok(catalogRef.current),
    save: (next): Result<void, AppError> => {
      // eslint-disable-next-line functional/immutable-data -- テスト境界: in-memory Repository の current 差し替え
      catalogRef.current = next;
      return ok(undefined);
    },
  };

  const schedule: LiveScheduleRepository = {
    load: () => ok(scheduleRef.current),
    save: (next): Result<void, AppError> => {
      // eslint-disable-next-line functional/immutable-data -- テスト境界: in-memory Repository の current 差し替え
      scheduleRef.current = next;
      return ok(undefined);
    },
  };

  return {
    catalog,
    schedule,
    getCatalog: () => catalogRef.current,
    getSchedule: () => scheduleRef.current,
  };
};

// chain test では retry 挙動の検証は別 file に委ねるためリトライ無し設定で gateway を組む。
const TEST_NO_RETRY: RetryConfig = { errorReporter: NOOP_ERROR_REPORTER, maxAttempts: 1, baseDelayMs: 0 };

const runRepository: RunRepository = {
      findByGameId: () => ok(undefined),
      save: () => ok(undefined),
      remove: () => ok(undefined),
      removeAll: () => ok(undefined),
    };

describe('マスター取込の分類反映（parser → gateway → use-case → LiveSchedule）', () => {
  it.each([false, true])('不正な行の予定と未配置予備を保持し、実際に消えた行だけを除外する（削除あり: %s）', async (deleteRow) => {
    const header = ['ゲームタイトル', 'カテゴリ', '機種', '予定時間', '準備時間', '走者', '解説者', '種別'];
    const upcoming = ['次のゲーム', 'Any%', 'PC', '1:00', '0:10', '走者', '', ''];
    const backup = ['予備ゲーム', '100%', 'PC', '1:00', '0:10', '予備走者', '', 'バックアップ'];
    const removed = ['削除するゲーム', 'Any%', 'PC', '1:00', '0:10', '走者', '', ''];
    const current = ['現在のゲーム', 'Any%', 'PC', '1:00', '0:10', '現在の走者', '', ''];
    const original = parseMasterRows([header, upcoming, backup, removed, current], []);
    if (!isOk(original)) throw new Error(original.error.message);
    const upcomingGame = original.data.games[0];
    const backupGame = original.data.games[1];
    const removedGame = original.data.games[2];
    const currentGame = original.data.games[3];
    if (!upcomingGame || !backupGame || !removedGame || !currentGame) throw new Error('ゲームが不足しています');
    const schedule = LiveSchedule.create({ entries: [
      { gameId: currentGame.id, status: 'current', prepTimeSeconds: 600 },
      {
        gameId: upcomingGame.id,
        status: 'scheduled',
        scheduledStartTime: '2026-01-01T01:00:00.000Z',
        prepTimeSeconds: 600,
      },
      { gameId: removedGame.id, status: 'scheduled', prepTimeSeconds: 600 },
    ] });
    if (!isOk(schedule)) throw new Error(schedule.error.message);
    const repositories = createInMemoryRepos();
    const catalog = GameCatalog.create(original.data.games);
    if (!isOk(catalog)) throw new Error(catalog.error.message);
    repositories.catalog.save(catalog.data);
    repositories.schedule.save(schedule.data);
    const invalidRows = [upcoming, backup].map((row) => row.map((cell, index) =>
      index === 3 ? '1:xx' : index === 4 ? '0:30' : cell,
    ));
    const gateway = createMasterCatalogGateway(
      () => Promise.resolve({
        master: [header, ...invalidRows, current, ...(deleteRow ? [] : [removed])],
        performer: [],
      }),
      TEST_NO_RETRY,
    );
    const useCase = new ImportMasterAndReconcileScheduleUseCase({
        scheduleEndingStore: { save: (): void => undefined },
      gateway,
      repository: repositories.catalog,
      liveScheduleRepository: repositories.schedule,
      runRepository,
    });

    const result = await useCase.execute('diff');

    if (!isOk(result)) throw new Error(result.error.message);
    const savedSchedule = repositories.getSchedule();
    expect(savedSchedule.toSnapshot().entries.find((entry) => entry.gameId === upcomingGame.id)).toEqual({
      gameId: upcomingGame.id,
      status: 'scheduled',
      scheduledStartTime: '2026-01-01T01:00:00.000Z',
      prepTimeSeconds: 600,
    });
    expect(savedSchedule.toSnapshot().entries.find((entry) => entry.gameId === removedGame.id)?.status)
      .toBe(deleteRow ? 'cancelled' : 'scheduled');
    expect(savedSchedule.toSnapshot().entries.some((entry) => entry.gameId === backupGame.id)).toBe(false);
    expect(repositories.getCatalog().findById(upcomingGame.id)?.toSnapshot()).toEqual(upcomingGame.toSnapshot());
    expect(repositories.getCatalog().findById(backupGame.id)?.toSnapshot()).toEqual(backupGame.toSnapshot());
    expect(result.data.warnings).toEqual([
      { rowNumber: 2, title: '次のゲーム', reason: '予定時間の解析に失敗: 時間形式が不正です: 1:xx' },
      { rowNumber: 3, title: '予備ゲーム', reason: '予定時間の解析に失敗: 時間形式が不正です: 1:xx' },
    ]);
    expect(result.data.removedTitles).toEqual(deleteRow ? ['削除するゲーム'] : []);
    expect(result.data.breakdown).toEqual({ added: 0, updated: 0, skipped: deleteRow ? 1 : 2 });

  });

  it('実シート相当の fixture(R21-R23=バックアップ)を replace 取込すると backup 行は entries に積まれず catalog に残る(BackupPoolArea に分類表示される)', async () => {
    const sheet = buildRealSheetEquivalent();
    const gateway = createMasterCatalogGateway(
      () => Promise.resolve({ master: sheet, performer: [] }),
      TEST_NO_RETRY,
    );
    const {
      catalog: catalogRepo,
      schedule: scheduleRepo,
      getCatalog,
      getSchedule,
    } = createInMemoryRepos();

    const useCase = new ImportMasterAndReconcileScheduleUseCase({
        scheduleEndingStore: { save: (): void => undefined },
      gateway,
      repository: catalogRepo,
      liveScheduleRepository: scheduleRepo,
      runRepository,
    });

    const importResult = await useCase.execute('replace');
    expect(isOk(importResult)).toBe(true);
    if (!isOk(importResult)) return;

    expect(importResult.data.backupCount).toBe(3);
    expect(importResult.data.scheduleCount).toBe(1);

    const entries = getSchedule().toSnapshot().entries;
    const games = getCatalog().toSnapshot().games;
    const entryIds = new Set(entries.map((entry) => entry.gameId));
    const scheduledTitles = entries.map((entry) => games.find((game) => game.id === entry.gameId)?.title);
    const poolTitles = games.filter((game) => !entryIds.has(game.id)).map((game) => game.title);

    expect(scheduledTitles).toEqual(['Schedule Game 1']);
    expect(poolTitles).toEqual([
      'Ys IX: Monstrum Nox',
      'The Legend of Heroes: Trails of Cold Steel II',
      'The Legend of Heroes: Trails of Cold Steel IV',
    ]);
  });
});
