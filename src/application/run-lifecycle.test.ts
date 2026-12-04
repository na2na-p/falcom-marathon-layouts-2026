import { describe, expect, it, vi } from 'vitest';

import { ensureRunForCurrent } from '@/application/run-lifecycle';
import type { CreateGameParams } from '@/domain/game/game';
import { Game } from '@/domain/game/game';
import { GameCatalog } from '@/domain/game/game-catalog';
import { createGameId } from '@/domain/game/game-id';
import { createPerformerId } from '@/domain/performer/performer-id';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import { computeTimerStatus, Run } from '@/domain/run/run';
import { isOk, ok } from '@/domain/shared/result';


// テスト境界: Game.create を直接叩く最小ヘルパ(title 検証時のみ override)。
const makeGame = (id: string, overrides: Partial<CreateGameParams> = {}): Game => {
  const created = Game.create({
    id,
    title: `Game ${id}`,
    estimateSeconds: 20 * 60,
    defaultPrepSeconds: 60,
    performers: [{ id: `${id}-p1`, displayName: 'R', role: 'runner' }],
    ...overrides,
  });
  if (!isOk(created)) throw new Error('テスト前提崩れ: Game.create 失敗');
  return created.data;
};

// Catalog Repository の最小モック(toSnapshot 経由で全 game を取り出すための load のみ十分)。
const catalogRepoFromGames = (games: readonly Game[]): GameCatalogRepository => {
  const catalog = GameCatalog.create(games);
  if (!isOk(catalog)) throw new Error('テスト前提崩れ: GameCatalog.create 失敗');
  return {
    load: () => ok(catalog.data),
    save: vi.fn(() => ok(undefined)),
  };
};

describe('ensureRunForCurrent', () => {
  it('current 不在のときは Run 自動生成を行わず true を返す(no-op)', () => {
    const empty = LiveSchedule.create({ entries: [] });
    if (!isOk(empty)) throw new Error('テスト前提崩れ');
    const runSaveMock = vi.fn(() => ok(undefined));
    const runRepo: RunRepository = {
      findByGameId: vi.fn(() => ok(undefined)),
      save: runSaveMock,
      remove: vi.fn(() => ok(undefined)),
      removeAll: vi.fn(() => ok(undefined)),
    };

    const result = ensureRunForCurrent(
      empty.data,
      runRepo,
      catalogRepoFromGames([makeGame('g1')]),
    );

    expect(isOk(result)).toBe(true);
    expect(runSaveMock).not.toHaveBeenCalled();
  });

  it('current ありで Run 未生成のとき GameCatalog から走者解決して Run を自動生成し保存する(notStarted・anchor 未生成)', () => {
    const schedule = LiveSchedule.create({
      entries: [{ gameId: 'g1', status: 'current' }],
    });
    if (!isOk(schedule)) throw new Error('テスト前提崩れ');
    const runSaveMock = vi.fn<RunRepository['save']>(() => ok(undefined));
    const runRepo: RunRepository = {
      findByGameId: vi.fn(() => ok(undefined)),
      save: runSaveMock,
      remove: vi.fn(() => ok(undefined)),
      removeAll: vi.fn(() => ok(undefined)),
    };

    const result = ensureRunForCurrent(
      schedule.data,
      runRepo,
      catalogRepoFromGames([
        makeGame('g1', {
          performers: [
            { id: 'g1-p1', displayName: 'R1', role: 'runner' },
            { id: 'g1-com', displayName: 'C', role: 'commentator' },
          ],
        }),
      ]),
    );

    expect(isOk(result)).toBe(true);
    expect(runSaveMock).toHaveBeenCalledTimes(1);
    const savedRun = runSaveMock.mock.calls[0]?.[0];
    expect(savedRun).toBeDefined();
    if (savedRun === undefined) throw new Error('unreachable');
    const snapshot = savedRun.toSnapshot();
    expect(snapshot.gameId).toBe('g1');
    // タイマー自動起動は含まない (運用上、operator が ▶ を押すまで anchor は確定しない)。
    expect(snapshot.anchor).toBeUndefined();
    expect(computeTimerStatus(snapshot)).toBe('notStarted');
    // runner のみ初期化 (commentator は除外)。
    expect(snapshot.runnerStates.map((rs) => rs.performerId)).toEqual(['g1-p1']);
  });

  it('current の Run が既に生成済みなら自動生成を skip して true を返す (冪等)', () => {
    const schedule = LiveSchedule.create({
      entries: [{ gameId: 'g1', status: 'current' }],
    });
    if (!isOk(schedule)) throw new Error('テスト前提崩れ');
    // 既に走者 populate 済みの Run を mock として返す。
    const performerIdResult = createPerformerId('g1-p1');
    if (!isOk(performerIdResult)) throw new Error('テスト前提崩れ: PerformerId');
    const gameIdResult = createGameId('g1');
    if (!isOk(gameIdResult)) throw new Error('テスト前提崩れ: GameId');
    const opened = Run.create(gameIdResult.data, [performerIdResult.data]);
    if (!isOk(opened)) throw new Error('テスト前提崩れ: Run.create 失敗');
    const runSaveMock = vi.fn(() => ok(undefined));
    const runRepo: RunRepository = {
      findByGameId: vi.fn(() => ok(opened.data)),
      save: runSaveMock,
      remove: vi.fn(() => ok(undefined)),
      removeAll: vi.fn(() => ok(undefined)),
    };

    const result = ensureRunForCurrent(
      schedule.data,
      runRepo,
      catalogRepoFromGames([makeGame('g1')]),
    );

    expect(isOk(result)).toBe(true);
    expect(runSaveMock).not.toHaveBeenCalled();
  });

  it('Game が GameCatalog に無いときは自動生成を skip して true を返す(best-effort)', () => {
    const schedule = LiveSchedule.create({
      entries: [{ gameId: 'g1', status: 'current' }],
    });
    if (!isOk(schedule)) throw new Error('テスト前提崩れ');
    const runSaveMock = vi.fn(() => ok(undefined));
    const runRepo: RunRepository = {
      findByGameId: vi.fn(() => ok(undefined)),
      save: runSaveMock,
      remove: vi.fn(() => ok(undefined)),
      removeAll: vi.fn(() => ok(undefined)),
    };

    const result = ensureRunForCurrent(
      schedule.data,
      runRepo,
      catalogRepoFromGames([]),
    );

    expect(isOk(result)).toBe(true);
    expect(runSaveMock).not.toHaveBeenCalled();
  });

});
