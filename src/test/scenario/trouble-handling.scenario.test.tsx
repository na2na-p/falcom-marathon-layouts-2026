import { cleanup, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  basicMaster,
  dayOfChangesEndingRow,
  hoshiRow,
  kazeRow,
  masterFromRows,
  tsukiRow,
  umiRow,
} from '@/test/scenario/fixtures';
import { createScenarioWorld } from '@/test/scenario/scenario-world';
import { refreshWaiting, single, waiting } from '@/test/scenario/screens';
import {
  finishRunner,
  game,
  importMaster,
  reflectNextGame,
  runner,
  scheduleEntry,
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

describe('当日の対応', () => {
  it.each(['体調不良', ''])(
    '単走を理由「%s」でリタイアすると次のゲームへ引き継げる',
    async (reason) => {
      using world = createScenarioWorld(basicMaster());
      await importMaster(world);
      await startRunner(world, 'レダ族の集落', 'アドル');
      await world.advance(5000);

      await world.success('runner:forfeit', {
        ...runner(world, 'レダ族の集落', 'アドル'),
        reason,
      });

      expect(scheduleEntry(world, 'レダ族の集落').status).toBe('closing');
      expect(world.replicant('activeRun').value?.run?.runnerStates[0]).toMatchObject({
        status: 'forfeit',
        forfeitResult: { reason },
      });
      await reflectNextGame(world, 'レダ族の集落');
      expect(scheduleEntry(world, 'リモージュ').status).toBe('current');
    },
  );

  it('並走中に一人がリタイアしても他の走者が完走するまで枠を継続する', async () => {
    using world = createScenarioWorld(basicMaster());
    await importMaster(world);
    await switchToGame(world, 'リモージュ');
    await startAllRunners(world, 'リモージュ');
    await world.advance(5000);

    await world.success('runner:forfeit', {
      ...runner(world, 'リモージュ', 'ドギ'),
      reason: '体調不良',
    });

    expect(scheduleEntry(world, 'リモージュ').status).toBe('current');
    const states = world.replicant('activeRun').value?.run?.runnerStates;
    expect(states?.find((state) => state.performerId === runner(world, 'リモージュ', 'ドギ').performerId))
      .toMatchObject({
        status: 'forfeit',
        forfeitResult: { reason: '体調不良' },
      });
    const gashId = runner(world, 'リモージュ', 'ガッシュ').performerId;
    expect(states?.find((state) => state.performerId === gashId)?.status).toBe('running');
    await world.advance(2000);
    await finishRunner(world, 'リモージュ', 'ガッシュ');
    expect(scheduleEntry(world, 'リモージュ').status).toBe('closing');
  });

  it('完走タイムを訂正すると配信画面が更新され時計は再開しない', async () => {
    using world = createScenarioWorld(basicMaster());
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    await finishRunner(world, 'レダ族の集落', 'アドル');

    await world.success('runner:edit', {
      ...runner(world, 'レダ族の集落', 'アドル'),
      action: 'adjust',
      finishTimeSeconds: 123,
    });
    await world.advance(2000);

    expect(single(world).getByTestId('single-timer').textContent).toBe('00:02:03');
    expect(world.replicant('activeRun').value?.run?.runnerStates[0])
      .toMatchObject({
        status: 'finished',
        finishTimeSeconds: 123,
      });
    expect(world.replicant('timerDisplay').value?.status).toBe('finished');
    await reflectNextGame(world, 'レダ族の集落');
    expect(world.mirrors().at(-1)?.find((entry) => entry.gameTitle === 'レダ族の集落')).toEqual({
      startTime: '2026-06-21T01:00:00.000Z',
      gameTitle: 'レダ族の集落',
      category: 'Any%',
      runnerNames: ['アドル'],
      platform: 'PC',
      estimateSeconds: 3600,
    });
  });

  it('完走タイムの訂正は予定に反映され配信予定には引継ぎ後に反映される', async () => {
    using world = createScenarioWorld(basicMaster());
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    const viewBefore = structuredClone(world.replicant('runScheduleView').value);

    await world.success('runner:edit', {
      ...runner(world, 'レダ族の集落', 'アドル'),
      action: 'adjust',
      finishTimeSeconds: 123,
    });

    expect(scheduleEntry(world, 'レダ族の集落').runnerResults).toEqual([
      {
        performerId: runner(world, 'レダ族の集落', 'アドル').performerId,
        finishTimeSeconds: 123,
      },
    ]);
    expect(scheduleEntry(world, 'レダ族の集落').finalElapsedSeconds).toBe(123);
    expect(world.replicant('runScheduleView').value).toEqual(viewBefore);
    await reflectNextGame(world, 'レダ族の集落');
    const entry = world.replicant('runScheduleView').value?.entries
      .find((item) => item.gameId === game(world, 'レダ族の集落').id);
    expect(entry?.runnerResults).toEqual([
      {
        performerId: runner(world, 'レダ族の集落', 'アドル').performerId,
        finishTimeSeconds: 123,
      },
    ]);
  });

  it('並走の計測をやり直すと全走者がゼロから再開する', async () => {
    using world = createScenarioWorld(basicMaster());
    await importMaster(world);
    await switchToGame(world, 'リモージュ');
    await startAllRunners(world, 'リモージュ');
    await world.advance(10000);
    const screen = waiting(world);
    expect(screen.getByTestId('next-game-title').textContent).toBe('カナン諸島');

    await world.success('master:resetAll', { gameId: game(world, 'リモージュ').id });

    expect(world.replicant('timerDisplay').value).toMatchObject({
      status: 'notStarted',
      elapsedSeconds: 0,
    });
    expect(world.replicant('activeRun').value?.run?.runnerStates.map((state) => state.status))
      .toEqual(['notStarted', 'notStarted']);
    refreshWaiting(world, screen);
    expect(screen.getByTestId('next-game-title').textContent).toBe('リモージュ');
    await world.advance(3000);
    await startAllRunners(world, 'リモージュ');
    await world.advance(4000);
    expect(world.replicant('timerDisplay').value?.elapsedSeconds).toBe(4);
  });

  it('未開始のゲームを並べ替えると待機画面の順番と予定時刻が変わる', async () => {
    using world = createScenarioWorld(masterFromRows([hoshiRow, kazeRow, tsukiRow, umiRow, dayOfChangesEndingRow]));
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    const first = game(world, 'レダ族の集落');
    const second = game(world, 'リモージュ');
    const third = game(world, 'カナン諸島');
    const fourth = game(world, 'エメラス工房');

    await world.success('schedule:reorder', {
      orderedGameIds: [first.id, fourth.id, third.id, second.id],
    });
    await world.advance(1000);

    const screen = waiting(world);
    expect(screen.getByTestId('next-game-title').textContent).toBe('エメラス工房');
    const upcoming = within(screen.getByTestId('upcoming-list'));
    const upcomingRows = upcoming.getAllByTestId(
      (testId) => testId.startsWith('upcoming-item-') && testId !== 'upcoming-item-ending',
    );
    const upcomingTitles = upcomingRows.map((row) => within(row).getByTestId(
      (testId) => testId.startsWith('upcoming-title-') && !testId.endsWith('-measure'),
    ).textContent);
    expect(upcomingTitles).toEqual(['カナン諸島', 'リモージュ']);
    const thirdRow = within(screen.getByTestId(`upcoming-item-${third.id}`));
    expect(thirdRow.getByTestId(`upcoming-title-${third.id}`).textContent).toBe('カナン諸島');
    expect(thirdRow.getByTestId(`upcoming-time-${third.id}`).textContent).toBe('12:20 ~');
    const secondRow = within(screen.getByTestId(`upcoming-item-${second.id}`));
    expect(secondRow.getByTestId(`upcoming-title-${second.id}`).textContent).toBe('リモージュ');
    expect(secondRow.getByTestId(`upcoming-time-${second.id}`).textContent).toBe('13:30 ~');
    expect(world.replicant('liveSchedule').value?.entries.map((entry) => entry.gameId))
      .toEqual([first.id, fourth.id, third.id, second.id]);
    const before = structuredClone(world.replicant('liveSchedule').value);
    const error = await world.errorCode('schedule:reorder', {
      orderedGameIds: [fourth.id, first.id, third.id, second.id],
    });
    expect(error).toBe('VALIDATION');
    expect(world.replicant('liveSchedule').value).toEqual(before);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    await reflectNextGame(world, 'レダ族の集落');
    const finished = structuredClone(world.replicant('liveSchedule').value);
    const finishedError = await world.errorCode('schedule:reorder', {
      orderedGameIds: [third.id, fourth.id, first.id, second.id],
    });
    expect(finishedError).toBe('VALIDATION');
    expect(world.replicant('liveSchedule').value).toEqual(finished);
  });

  it('計測中の予定への即時切替は拒否され完走後に切り替わる', async () => {
    using world = createScenarioWorld(basicMaster());
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    const target = game(world, 'カナン諸島');
    const scheduleBefore = structuredClone(world.replicant('liveSchedule').value);
    const runBefore = structuredClone(world.replicant('activeRun').value);

    const error = await world.errorCode('schedule:goTo', {
      target: { gameId: target.id },
      commit: true,
    });

    expect(error).toBe('CONFLICT');
    expect(world.replicant('liveSchedule').value).toEqual(scheduleBefore);
    expect(world.replicant('activeRun').value).toEqual(runBefore);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    await switchToGame(world, 'カナン諸島');
    expect(scheduleEntry(world, 'カナン諸島').status).toBe('current');
  });

  it('リハーサル後に計測をリセットして最初へ戻すと結果が消える', async () => {
    using world = createScenarioWorld(basicMaster());
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    await reflectNextGame(world, 'レダ族の集落');
    await startAllRunners(world, 'リモージュ');
    await world.advance(3000);
    await world.success('master:resetAll', { gameId: game(world, 'リモージュ').id });

    await world.success('schedule:goTo', {
      target: 'first',
      commit: true,
    });

    const entries = world.replicant('liveSchedule').value?.entries;
    expect(entries?.map((entry) => entry.status)).toEqual(['current', 'scheduled', 'scheduled']);
    expect(scheduleEntry(world, 'レダ族の集落').runnerResults).toBeUndefined();
    expect(scheduleEntry(world, 'レダ族の集落').finalElapsedSeconds).toBeUndefined();
    expect(waiting(world).getByTestId('next-game-title').textContent).toBe('レダ族の集落');
    expect(world.replicant('timerDisplay').value).toMatchObject({
      status: 'notStarted',
      elapsedSeconds: 0,
    });
  });

  it('計測中は最初のゲームへの巻き戻しを拒否し進行状態を維持する', async () => {
    using world = createScenarioWorld(basicMaster());
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    await reflectNextGame(world, 'レダ族の集落');
    await startAllRunners(world, 'リモージュ');
    await world.advance(3000);
    const scheduleBefore = structuredClone(world.replicant('liveSchedule').value);
    const runBefore = structuredClone(world.replicant('activeRun').value);
    const timerBefore = structuredClone(world.replicant('timerDisplay').value);

    const error = await world.errorCode('schedule:goTo', {
      target: 'first',
      commit: true,
    });

    expect(error).toBe('CONFLICT');
    expect(world.replicant('liveSchedule').value).toEqual(scheduleBefore);
    expect(world.replicant('activeRun').value).toEqual(runBefore);
    expect(world.replicant('timerDisplay').value).toEqual(timerBefore);
  });
});
