import { cleanup, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { basicMaster } from '@/test/scenario/fixtures';
import { createScenarioWorld } from '@/test/scenario/scenario-world';
import { race, single, waiting } from '@/test/scenario/screens';
import {
  finishRunner,
  forfeitRunner,
  game,
  importMaster,
  reflectNextGame,
  runner,
  startAllRunners,
  startRunner,
  switchToGame,
} from '@/test/scenario/steps';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-06-21T01:00:00.000Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const fixture = basicMaster();
type World = ReturnType<typeof createScenarioWorld>;
const current = (world: World): string | undefined =>
  world
    .replicant('liveSchedule')
    .value?.entries.find((entry) => entry.status === 'current')?.gameId;

describe('配信の基本進行', () => {
  it('マスター取込後に待機画面へゲームと開始予定時刻が表示される', async () => {
    using world = createScenarioWorld(fixture);

    await importMaster(world);
    await world.advance(1000);

    const screen = waiting(world);
    expect(screen.getByTestId('next-game-title').textContent).toBe('レダ族の集落');
    const windGameId = game(world, 'リモージュ').id;
    const windRow = within(screen.getByTestId(`upcoming-item-${windGameId}`));
    expect(windRow.getByTestId(`upcoming-title-${windGameId}`).textContent).toBe('リモージュ');
    expect(windRow.getByTestId(`upcoming-time-${windGameId}`).textContent).toBe('11:10 ~');
    const moonGameId = game(world, 'カナン諸島').id;
    const moonRow = within(screen.getByTestId(`upcoming-item-${moonGameId}`));
    expect(moonRow.getByTestId(`upcoming-title-${moonGameId}`).textContent).toBe('カナン諸島');
    expect(moonRow.getByTestId(`upcoming-time-${moonGameId}`).textContent).toBe('12:20 ~');
    expect(world.replicant('timerDisplay').value?.status).toBe('notStarted');
  });
  it('単走を開始、一時停止、再開、完走するとタイムが確定する', async () => {
    using world = createScenarioWorld(fixture);

    await importMaster(world);
    await world.advance(1000);

    await switchToGame(world, 'レダ族の集落');
    await world.advance(1000);
    expect(waiting(world).getByTestId('next-game-title').textContent).toBe('レダ族の集落');
    cleanup();
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    expect(world.replicant('timerDisplay').value?.elapsedSeconds).toBe(5);
    await world.success('runner:pauseResume', {
      ...runner(world, 'レダ族の集落', 'アドル'),
      action: 'pause',
    });
    await world.advance(3000);
    await world.success('runner:pauseResume', {
      ...runner(world, 'レダ族の集落', 'アドル'),
      action: 'resume',
    });
    await world.advance(2000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(1000);
    expect(single(world).getByTestId('single-timer').textContent).toBe('00:00:07');
    const final = world.replicant('timerDisplay').value;
    await world.advance(5000);
    expect(world.replicant('timerDisplay').value).toEqual(final);
  });
  it('完走後に切り替えを反映すると次のゲームと情報バーが進む', async () => {
    using world = createScenarioWorld(fixture);

    await importMaster(world);
    await world.advance(1000);

    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    await reflectNextGame(world, 'レダ族の集落');
    expect(world.replicant('timerDisplay').value).toEqual({
      gameId: game(world, 'リモージュ').id,
      elapsedSeconds: 0,
      status: 'notStarted',
    });
    await world.advance(1000);
    expect(current(world)).toBe(game(world, 'リモージュ').id);
    expect(waiting(world).getByTestId('next-game-title').textContent).toBe('リモージュ');
    cleanup();
    expect(single(world).getByTestId('single-info-bar-next').textContent).toBe('Next: カナン諸島');
  });
  it('並走は全走者の結果が確定してから終了する', async () => {
    using world = createScenarioWorld(fixture);

    await importMaster(world);
    await world.advance(1000);

    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    await reflectNextGame(world, 'レダ族の集落');
    await world.advance(1000);
    await startAllRunners(world, 'リモージュ');
    await world.advance(5000);
    await finishRunner(world, 'リモージュ', 'ドギ');
    expect(current(world)).toBe(game(world, 'リモージュ').id);
    await forfeitRunner(world, 'リモージュ', 'ガッシュ');
    expect(
      world.replicant('liveSchedule').value?.entries.find(
        (entry) => entry.gameId === game(world, 'リモージュ').id,
      )?.status,
    ).toBe('closing');
    expect(
      world
        .replicant('activeRun')
        .value?.run?.runnerStates.find(
          (state) => state.performerId === runner(world, 'リモージュ', 'ガッシュ').performerId,
        )?.status,
    ).toBe('forfeit');
    const screen = race(world);
    const kaedeId = runner(world, 'リモージュ', 'ドギ').performerId;
    expect(screen.getByTestId(`race-runner-${kaedeId}-finish`).textContent).toBe('00:00:05');
  });
  it('最終ゲームでは情報バーと待機画面の次の予定がエンディングになる', async () => {
    using world = createScenarioWorld(fixture);

    await importMaster(world);
    await world.advance(1000);

    await switchToGame(world, 'カナン諸島');
    await world.advance(1000);
    expect(single(world).getByTestId('single-info-bar-next').textContent).toBe(
      'Next: エンディング',
    );
    cleanup();
    const screen = waiting(world);
    expect(screen.getByTestId('next-game-title').textContent).toBe('カナン諸島');
    const upcoming = within(screen.getByTestId('upcoming-list'));
    expect(upcoming.getAllByTestId(/^upcoming-item-/)).toHaveLength(1);
    const ending = within(upcoming.getByTestId('upcoming-item-ending'));
    expect(ending.getByTestId('upcoming-title-ending').textContent).toBe('エンディング');
    expect(ending.getByTestId('upcoming-time-ending').textContent).toBe('13:30 ~');
  });
  it('単走、並走、単走を通して全ゲームを完了しエンディングへ進む', async () => {
    using world = createScenarioWorld(fixture);

    await importMaster(world);
    await world.advance(1000);

    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    await reflectNextGame(world, 'レダ族の集落');
    await world.advance(1000);
    expect(current(world)).toBe(game(world, 'リモージュ').id);
    await startAllRunners(world, 'リモージュ');
    await world.advance(5000);
    await finishRunner(world, 'リモージュ', 'ドギ');
    await finishRunner(world, 'リモージュ', 'ガッシュ');
    await reflectNextGame(world, 'リモージュ');
    await world.advance(1000);
    expect(current(world)).toBe(game(world, 'カナン諸島').id);
    await startRunner(world, 'カナン諸島', 'オルハ');
    await world.advance(5000);
    await finishRunner(world, 'カナン諸島', 'オルハ');
    await reflectNextGame(world, 'カナン諸島');
    await world.advance(1000);

    const schedule = world.replicant('liveSchedule').value;
    expect(schedule?.entries.map((entry) => entry.status)).toEqual(['finished', 'finished', 'finished']);
    expect(schedule?.entries.filter((entry) => entry.status === 'current' || entry.status === 'closing')).toEqual([]);
    expect(world.replicant('activeRun').value?.run).toBeNull();
    expect(waiting(world).getByTestId('empty-notice-text').textContent).toBe('エンディング');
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
        startTime: '2026-06-21T01:00:07.000Z',
        gameTitle: 'リモージュ',
        category: 'Any%',
        runnerNames: ['ドギ', 'ガッシュ'],
        platform: 'PC',
        estimateSeconds: 3600,
      },
      {
        startTime: '2026-06-21T01:00:13.000Z',
        gameTitle: 'カナン諸島',
        category: 'All Bosses',
        runnerNames: ['オルハ'],
        platform: 'PC',
        estimateSeconds: 3600,
      },
    ]);
  });
});
