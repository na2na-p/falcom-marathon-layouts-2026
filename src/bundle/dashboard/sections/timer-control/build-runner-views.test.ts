import { describe, expect, it } from 'vitest';

import type { ActiveRunDTO } from '@/application/run-observation-contract';
import { buildRunnerViews } from '@/bundle/dashboard/sections/timer-control/build-runner-views';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';

const catalog: GameCatalogDTO = {
  games: [
    {
      id: 'g-7',
      title: 'タイトル A',
      estimateSeconds: 1800,
      defaultPrepSeconds: 300,
      performers: [
        { id: 'p-1', displayName: '走者A', role: 'runner' },
        { id: 'p-2', displayName: '走者B', role: 'runner' },
        { id: 'p-3', displayName: 'コメンタリ', role: 'commentator' },
      ],
    },
  ],
};

const baseActiveRun: ActiveRunDTO = {
  run: {
    gameId: 'g-7',
    correctionOffsetSeconds: 0,
    runnerStates: [
      { performerId: 'p-1', status: 'running' as const, pausedAccumulationSeconds: 0 },
      { performerId: 'p-2', status: 'finished' as const, pausedAccumulationSeconds: 0, finishTimeSeconds: 1234 },
    ],
  },
};

describe('buildRunnerViews', () => {
  it('gameId が空文字なら空配列を返す', () => {
    expect(buildRunnerViews(catalog, baseActiveRun, '')).toEqual([]);
  });

  it('カタログ未取込でも activeRun.runnerStates 走者は orphan として残る', () => {
    const views = buildRunnerViews(undefined, baseActiveRun, 'g-7');
    expect(views).toHaveLength(2);
    expect(views.map((v) => v.id)).toEqual(['p-1', 'p-2']);
    // catalog が居ない → 全員 inCatalog=false / displayName は (未登録) ラベル。
    expect(views.every((v) => !v.inCatalog)).toBe(true);
    expect(views.every((v) => v.displayName === '走者(未登録)')).toBe(true);
  });

  it('catalog 走者のうち runner role のみが返り commentator は除外される', () => {
    const views = buildRunnerViews(catalog, baseActiveRun, 'g-7');
    expect(views.map((v) => v.id)).toEqual(['p-1', 'p-2']);
    expect(views.some((v) => v.id === 'p-3')).toBe(false);
  });

  it('catalog 走者の displayName と RunnerState がマージされる (status / confirmed / finishTime)', () => {
    const views = buildRunnerViews(catalog, baseActiveRun, 'g-7');
    const p1 = views.find((v) => v.id === 'p-1');
    const p2 = views.find((v) => v.id === 'p-2');
    expect(p1?.displayName).toBe('走者A');
    expect(p1?.status).toBe('running');
    expect(p1?.confirmed).toBe(false);
    expect(p1?.present).toBe(true);
    expect(p1?.inCatalog).toBe(true);
    expect(p2?.displayName).toBe('走者B');
    expect(p2?.status).toBe('finished');
    expect(p2?.confirmed).toBe(true);
    expect(p2?.finishTimeSeconds).toBe(1234);
    expect(p2?.inCatalog).toBe(true);
  });

  it('catalog のみで RunnerState が未生成な走者は present=false / status=notStarted (Run 未生成時の防御)', () => {
    const views = buildRunnerViews(
      catalog,
      { run: null },
      'g-7',
    );
    expect(views).toHaveLength(2);
    for (const v of views) {
      expect(v.present).toBe(false);
      expect(v.status).toBe('notStarted');
      expect(v.confirmed).toBe(false);
    }
  });

  it('forfeit 走者も confirmed=true として扱う (revert 経路を有効化する判定基準)', () => {
    const views = buildRunnerViews(catalog, {
      run: {
        gameId: 'g-7',
        correctionOffsetSeconds: 0,
        runnerStates: [
          { performerId: 'p-1', status: 'forfeit' as const, pausedAccumulationSeconds: 0, finishTimeSeconds: 12, forfeitResult: { reason: '体調不良' } },
          { performerId: 'p-2', status: 'finished' as const, pausedAccumulationSeconds: 0, finishTimeSeconds: 1234 },
        ],
      },
    }, 'g-7');
    expect(views.find((v) => v.id === 'p-1')?.status).toBe('forfeit');
    expect(views.find((v) => v.id === 'p-1')?.confirmed).toBe(true);
  });

  it('catalog 走者 ∪ runnerFinishes-only 走者の表示順は catalog 走者 → catalog 外完走者', () => {
    const views = buildRunnerViews(catalog, {
      run: {
        gameId: 'g-7',
        correctionOffsetSeconds: 0,
        runnerStates: [
          { performerId: 'p-1', status: 'running' as const, pausedAccumulationSeconds: 0 },
          { performerId: 'p-2', status: 'finished' as const, pausedAccumulationSeconds: 0, finishTimeSeconds: 1234 },
          { performerId: 'p-ghost', status: 'finished' as const, pausedAccumulationSeconds: 0, finishTimeSeconds: 42 },
        ],
      },
    }, 'g-7');
    expect(views.map((v) => v.id)).toEqual(['p-1', 'p-2', 'p-ghost']);
  });

  it('catalog 不在の完走確定済走者は (未登録) ラベル + inCatalog=false で残る (取り残し救済)', () => {
    const views = buildRunnerViews(
      {
        games: [
          {
            id: 'g-7',
            title: 'タイトル A',
            estimateSeconds: 1800,
            defaultPrepSeconds: 300,
            performers: [],
          },
        ],
      },
      {
        run: {
          gameId: 'g-7',
          correctionOffsetSeconds: 0,
          runnerStates: [
            { performerId: 'p-ghost', status: 'finished' as const, pausedAccumulationSeconds: 0, finishTimeSeconds: 81 },
          ],
        },
      },
      'g-7',
    );
    expect(views).toHaveLength(1);
    expect(views[0]?.id).toBe('p-ghost');
    expect(views[0]?.displayName).toBe('走者(未登録)');
    expect(views[0]?.inCatalog).toBe(false);
    expect(views[0]?.confirmed).toBe(true);
  });

  it('activeRun.run.gameId が表示対象 gameId と異なるとき別 game の走者状態を混入させない (orphan 行なし・catalog 走者は全員 notStarted / present=false)', () => {
    const otherGameRun: ActiveRunDTO = {
      run: {
        gameId: 'g-other',
        correctionOffsetSeconds: 0,
        runnerStates: [
          { performerId: 'p-1', status: 'running' as const, pausedAccumulationSeconds: 0 },
          { performerId: 'p-2', status: 'finished' as const, pausedAccumulationSeconds: 0, finishTimeSeconds: 999 },
          { performerId: 'p-x', status: 'finished' as const, pausedAccumulationSeconds: 0, finishTimeSeconds: 42 },
        ],
      },
    };
    const views = buildRunnerViews(catalog, otherGameRun, 'g-7');
    // orphan 行が出ない: catalog runner のみが並ぶ
    expect(views.map((v) => v.id)).toEqual(['p-1', 'p-2']);
    expect(views.some((v) => !v.inCatalog)).toBe(false);
    // 別 game の状態は反映されず catalog 走者は全員 notStarted / present=false
    for (const v of views) {
      expect(v.status).toBe('notStarted');
      expect(v.present).toBe(false);
      expect(v.confirmed).toBe(false);
      expect(v.finishTimeSeconds).toBeUndefined();
    }
  });

  it('activeRun が undefined でも catalog 走者は notStarted / present=false で返る', () => {
    const views = buildRunnerViews(catalog, undefined, 'g-7');
    expect(views.map((v) => v.id)).toEqual(['p-1', 'p-2']);
    for (const v of views) {
      expect(v.present).toBe(false);
      expect(v.status).toBe('notStarted');
      expect(v.confirmed).toBe(false);
    }
  });

  it('単走 (走者 1 人) の catalog でも 1 件返る', () => {
    const single: GameCatalogDTO = {
      games: [
        {
          id: 'g-1',
          title: '単走ゲーム',
          estimateSeconds: 900,
          defaultPrepSeconds: 60,
          performers: [
            { id: 'p-solo', displayName: 'ソロ走者', role: 'runner' },
          ],
        },
      ],
    };
    const views = buildRunnerViews(
      single,
      {
        run: {
          gameId: 'g-1',
          correctionOffsetSeconds: 0,
          runnerStates: [{ performerId: 'p-solo', status: 'running' as const, pausedAccumulationSeconds: 0 }],
        },
      },
      'g-1',
    );
    expect(views).toHaveLength(1);
    expect(views[0]?.displayName).toBe('ソロ走者');
  });
});
