import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { basicMaster, endingRow, gameRow, masterFromRows } from '@/test/scenario/fixtures';
import { createScenarioWorld } from '@/test/scenario/scenario-world';
import { waiting } from '@/test/scenario/screens';
import {
  finishRunner,
  game,
  importMaster,
  reflectNextGame,
  runner,
  scheduleEntry,
  startAllRunners,
  startRunner,
} from '@/test/scenario/steps';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-06-21T01:00:00.000Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('障害と復旧', () => {
  it('配信中に再起動しても経過時間と結果を引き継いで次のゲームへ進める', async () => {
    using world = createScenarioWorld(basicMaster());

    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    await reflectNextGame(world, 'レダ族の集落');
    await startAllRunners(world, 'リモージュ');
    await world.advance(10000);
    await world.success('bgm:setTrackReason', {
      trackUri: 'spotify:track:a',
      reason: 'リクエスト',
    });
    const finished = structuredClone(world.replicant('liveSchedule').value?.entries[0]);
    const oldSchedule = world.replicant('liveSchedule');
    const staleListener = vi.fn();
    oldSchedule.on('change', staleListener);

    world.restart();
    expect(world.replicant('liveSchedule')).not.toBe(oldSchedule);
    expect(world.replicant('timerDisplay').value?.elapsedSeconds).toBe(10);
    await world.advance(5000);

    expect(world.replicant('timerDisplay').value?.elapsedSeconds).toBe(15);
    expect(world.replicant('liveSchedule').value?.entries[0]).toEqual(finished);
    expect(world.replicant('liveSchedule').value?.entries[0]?.finalElapsedSeconds).toBe(5);
    expect(world.replicant('liveSchedule').value?.entries[1]?.status).toBe('current');
    expect(world.replicant('currentGameId').value).toEqual({
      gameId: game(world, 'リモージュ').id,
    });
    expect(waiting(world).getByTestId('next-game-title').textContent).toBe('カナン諸島');
    expect(world.replicant('bgmTrackReasons').value).toEqual({
      entries: [
        {
          trackUri: 'spotify:track:a',
          reason: 'リクエスト',
        },
      ],
    });
    await finishRunner(world, 'リモージュ', 'ドギ');
    await finishRunner(world, 'リモージュ', 'ガッシュ');
    await reflectNextGame(world, 'リモージュ');
    expect(world.replicant('liveSchedule').value?.entries[2]?.status).toBe('current');
    expect(world.replicant('currentGameId').value).toEqual({
      gameId: game(world, 'カナン諸島').id,
    });
    expect(staleListener).not.toHaveBeenCalled();
  });

  it('マスター取得が失敗しても予定を保ち復旧後に再取込できる', async () => {
    using world = createScenarioWorld(basicMaster());
    await importMaster(world);
    const catalog = structuredClone(world.replicant('gameCatalog').value);
    const schedule = structuredClone(world.replicant('liveSchedule').value);
    world.failNextMaster();

    expect(await world.errorCode('master:import', {
      mode: 'diff',
    })).toBe('EXTERNAL');
    expect(world.replicant('gameCatalog').value).toEqual(catalog);
    expect(world.replicant('liveSchedule').value).toEqual(schedule);
    world.setMaster(masterFromRows([
      gameRow({
        title: 'レダ族の集落',
        runners: 'アドル',
        time: '2026/06/21 10:00',
      }),
      gameRow({
        title: 'リモージュ',
        runners: 'ドギ, ガッシュ',
        time: '2026/06/21 11:10',
        prep: '0:30',
      }),
      gameRow({
        title: 'カナン諸島',
        runners: 'オルハ',
        category: 'All Bosses',
        time: '2026/06/21 12:40',
      }),
      gameRow({
        title: 'エメラス工房',
        runners: 'イーシャ',
        time: '2026/06/21 13:50',
      }),
      endingRow('2026/06/21 15:00'),
    ]));

    await world.success('master:import', {
      mode: 'diff',
    });
    expect(world.replicant('gameCatalog').value?.games.map((entry) => entry.title)).toEqual([
      'レダ族の集落',
      'リモージュ',
      'カナン諸島',
      'エメラス工房',
    ]);
    expect(game(world, 'リモージュ').defaultPrepSeconds).toBe(1800);
    expect(game(world, 'エメラス工房')).toMatchObject({
      title: 'エメラス工房',
      estimateSeconds: 3600,
      defaultPrepSeconds: 600,
    });
    expect(world.replicant('liveSchedule').value?.entries).toHaveLength(4);
    expect(scheduleEntry(world, 'リモージュ')).toMatchObject({
      status: 'scheduled',
      prepTimeSeconds: 1800,
    });
    expect(scheduleEntry(world, 'エメラス工房')).toMatchObject({
      status: 'scheduled',
      prepTimeSeconds: 600,
    });
  });

  it('ライブシートが停止しても配信を進め復旧後に最新状態を書き出す', async () => {
    using world = createScenarioWorld(basicMaster());
    await importMaster(world);
    await world.advance(1000);
    world.setMirrorFailure(true);

    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    expect(world.replicant('liveSchedule').value?.entries[0]?.status).toBe('closing');
    expect(world.logs().some((entry) => entry.includes('mirror unavailable'))).toBe(true);
    world.setMirrorFailure(false);
    await reflectNextGame(world, 'レダ族の集落');
    await world.advance(1000);

    expect(world.mirrors().at(-1)).toEqual([
      {
        startTime: '2026-06-21T01:00:01.000Z',
        gameTitle: 'レダ族の集落',
        category: 'Any%',
        runnerNames: ['アドル'],
        platform: 'PC',
        estimateSeconds: 3600,
      },
      {
        startTime: '2026-06-21T01:10:06.000Z',
        gameTitle: 'リモージュ',
        category: 'Any%',
        runnerNames: ['ドギ', 'ガッシュ'],
        platform: 'PC',
        estimateSeconds: 3600,
      },
      {
        startTime: '2026-06-21T02:20:06.000Z',
        gameTitle: 'カナン諸島',
        category: 'All Bosses',
        runnerNames: ['オルハ'],
        platform: 'PC',
        estimateSeconds: 3600,
      },
    ]);
  });

  it('完走済み走者への再送は成功し確定結果を維持する', async () => {
    using world = createScenarioWorld(basicMaster());
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(10000);
    const active = structuredClone(world.replicant('activeRun').value);
    const schedule = structuredClone(world.replicant('liveSchedule').value);
    const timer = structuredClone(world.replicant('timerDisplay').value);

    const result = await world.send('runner:finish', runner(world, 'レダ族の集落', 'アドル'));

    expect(result).toMatchObject({
      success: true,
    });
    expect(world.replicant('activeRun').value).toEqual(active);
    expect(world.replicant('liveSchedule').value).toEqual(schedule);
    expect(world.replicant('timerDisplay').value).toEqual(timer);
    expect(world.replicant('timerDisplay').value).toMatchObject({
      elapsedSeconds: 5,
      status: 'finished',
    });
  });

  it('不正な選曲理由を受け付けず保存済みの理由を維持する', async () => {
    using world = createScenarioWorld(basicMaster());
    await world.success('bgm:setTrackReason', {
      trackUri: 'spotify:track:a',
      reason: 'リクエスト',
    });
    const reasons = structuredClone(world.replicant('bgmTrackReasons').value);

    expect(await world.send('bgm:setTrackReason', {
      trackUri: 'spotify:track:a',
      reason: 42,
    })).toEqual({
      success: false,
      error: {
        code: 'VALIDATION',
        message: '選曲理由は文字列で指定してください',
      },
    });
    expect(world.replicant('bgmTrackReasons').value).toEqual(reasons);
  });

  it('不正な操作を受け付けず配信状態を維持する', async () => {
    using world = createScenarioWorld(basicMaster());
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    const operations = [
      {
        name: 'schedule:goTo',
        payload: {
          target: {
            gameId: 'unknown',
          },
          commit: true,
        },
        code: 'NOT_FOUND',
      },
      {
        name: 'runner:start',
        payload: runner(world, 'リモージュ', 'ドギ'),
        code: 'NOT_FOUND',
      },
      {
        name: 'runner:forfeit',
        payload: {
          gameId: game(world, 'レダ族の集落').id,
          performerId: 'unknown',
          reason: '棄権',
        },
        code: 'NOT_FOUND',
      },
      {
        name: 'runner:start',
        payload: {},
        code: 'VALIDATION',
      },
      {
        name: 'runner:finish',
        payload: {
          gameId: 42,
          performerId: 'x',
        },
        code: 'VALIDATION',
      },
      {
        name: 'schedule:goTo',
        payload: {
          target: 'next',
          commit: 'yes',
        },
        code: 'VALIDATION',
      },
    ];

    for (const operation of operations) {
      const schedule = structuredClone(world.replicant('liveSchedule').value);
      const active = structuredClone(world.replicant('activeRun').value);
      expect(await world.errorCode(operation.name, operation.payload)).toBe(operation.code);
      expect(world.replicant('liveSchedule').value).toEqual(schedule);
      expect(world.replicant('activeRun').value).toEqual(active);
    }
  });
});
