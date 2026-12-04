import { cleanup, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  backupRow,
  dayOfChangesEndingRow,
  endingRow,
  gameRow,
  hoshiRow,
  kazeRow,
  masterFromRows,
  negativePrepMaster,
  tsukiRow,
  umiRow,
} from '@/test/scenario/fixtures';
import { createScenarioWorld } from '@/test/scenario/scenario-world';
import { single, waiting } from '@/test/scenario/screens';
import {
  finishRunner,
  game,
  importMaster,
  reflectNextGame,
  scheduleEntry,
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

const rows = [hoshiRow, kazeRow, tsukiRow, umiRow, backupRow, dayOfChangesEndingRow];
const fixture = masterFromRows(rows);

describe('当日の予定変更', () => {
  it('取込直後の現在ゲームを中止すると次のゲームの未開始タイマーへ即時に切り替わる', async () => {
    using world = createScenarioWorld(masterFromRows([hoshiRow, kazeRow, dayOfChangesEndingRow]));
    await importMaster(world);

    await world.success('schedule:skip', { gameId: game(world, 'レダ族の集落').id });

    const nextGameId = game(world, 'リモージュ').id;
    expect(scheduleEntry(world, 'リモージュ').status).toBe('current');
    expect(world.replicant('activeRun').value).toMatchObject({
      run: { gameId: nextGameId, runnerStates: [{ status: 'notStarted' }] },
    });
    expect(world.replicant('timerDisplay').value).toEqual({
      gameId: nextGameId,
      elapsedSeconds: 0,
      status: 'notStarted',
    });
  });

  it('全ゲーム中止後に中止を取り消すと復帰した現在ゲームの未開始タイマーを即時に表示する', async () => {
    using world = createScenarioWorld(masterFromRows([hoshiRow, kazeRow, dayOfChangesEndingRow]));
    await importMaster(world);
    const kaze = game(world, 'リモージュ');
    await world.success('schedule:skip', { gameId: game(world, 'レダ族の集落').id });
    await world.success('schedule:skip', { gameId: kaze.id });
    expect(world.replicant('activeRun').value).toEqual({ run: null });
    expect(world.replicant('timerDisplay').value).toEqual({
      gameId: null,
      elapsedSeconds: 0,
      status: 'notStarted',
    });

    await world.success('schedule:skip', { gameId: kaze.id, undo: true });

    expect(scheduleEntry(world, 'リモージュ').status).toBe('current');
    expect(world.replicant('activeRun').value).toMatchObject({
      run: { gameId: kaze.id, runnerStates: [{ status: 'notStarted' }] },
    });
    expect(world.replicant('timerDisplay').value).toEqual({
      gameId: kaze.id,
      elapsedSeconds: 0,
      status: 'notStarted',
    });
  });

  it('枠継続中に後続ゲームを中止して取り消しても完走タイマーと枠を維持する', async () => {
    using world = createScenarioWorld(fixture);
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    const run = world.replicant('activeRun').value;
    const timer = world.replicant('timerDisplay').value;
    const kaze = game(world, 'リモージュ');

    await world.success('schedule:skip', { gameId: kaze.id });

    expect(scheduleEntry(world, 'レダ族の集落').status).toBe('closing');
    expect(world.replicant('activeRun').value).toEqual(run);
    expect(world.replicant('timerDisplay').value).toEqual(timer);

    await world.success('schedule:skip', { gameId: kaze.id, undo: true });

    expect(scheduleEntry(world, 'レダ族の集落').status).toBe('closing');
    expect(world.replicant('activeRun').value).toEqual(run);
    expect(world.replicant('timerDisplay').value).toEqual(timer);
  });

  it('負の準備時間を含むマスターを取り込むと開始予定が前倒しされる', async () => {
    using world = createScenarioWorld(negativePrepMaster());

    await importMaster(world);

    const kaze = game(world, 'リモージュ');
    const entry = scheduleEntry(world, 'リモージュ');
    expect(kaze.defaultPrepSeconds).toBe(-600);
    expect(entry.prepTimeSeconds).toBe(-600);
    expect(entry.scheduledStartTime).toBe('2026-06-21T01:50:00.000Z');
    const screen = waiting(world);
    const row = within(screen.getByTestId(`upcoming-item-${kaze.id}`));
    expect(row.getByTestId(`upcoming-title-${kaze.id}`).textContent).toBe('リモージュ');
    expect(row.getByTestId(`upcoming-time-${kaze.id}`).textContent).toBe('10:50 ~');
  });

  it('進行中に次のゲームを中止すると待機画面とミラーの予定から消える', async () => {
    using world = createScenarioWorld(fixture);
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(1000);
    const kaze = game(world, 'リモージュ');

    await world.success('schedule:skip', { gameId: kaze.id });
    await world.advance(1000);

    const screen = waiting(world);
    const kazeUpcomingRow = screen.queryByTestId(`upcoming-item-${kaze.id}`);
    expect(kazeUpcomingRow).toBeNull();
    expect(screen.getByTestId('next-game-title').textContent).toBe('カナン諸島');
    cleanup();
    const latestMirror = world.mirrors().at(-1);
    expect(latestMirror).toEqual([
      {
        startTime: '2026-06-21T01:00:00.000Z',
        gameTitle: 'レダ族の集落',
        category: 'Any%',
        runnerNames: ['アドル'],
        platform: 'PC',
        estimateSeconds: 3600,
      },
      {
        startTime: '2026-06-21T02:10:00.000Z',
        gameTitle: 'カナン諸島',
        category: 'Any%',
        runnerNames: ['オルハ'],
        platform: 'PC',
        estimateSeconds: 3600,
      },
      {
        startTime: '2026-06-21T03:20:00.000Z',
        gameTitle: 'エメラス工房',
        category: 'Any%',
        runnerNames: ['イーシャ'],
        platform: 'PC',
        estimateSeconds: 3600,
      },
    ]);
  });

  it('中止は待機画面に反映され配信画面は引継ぎまで凍結される', async () => {
    using world = createScenarioWorld(fixture);
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(1000);
    const kaze = game(world, 'リモージュ');

    await world.success('schedule:skip', { gameId: kaze.id });
    await world.advance(1000);

    const waitingScreen = waiting(world);
    expect(waitingScreen.getByTestId('next-game-title').textContent).toBe('カナン諸島');
    cleanup();
    const frozenScreen = single(world);
    expect(frozenScreen.getByTestId('single-info-bar-next').textContent).toBe('Next: リモージュ');
    cleanup();

    await finishRunner(world, 'レダ族の集落', 'アドル');
    await reflectNextGame(world, 'レダ族の集落');
    await world.advance(1000);

    const tsukiEntry = scheduleEntry(world, 'カナン諸島');
    expect(tsukiEntry.status).toBe('current');
    const reflectedScreen = single(world);
    expect(reflectedScreen.getByTestId('single-info-bar-next').textContent).toBe('Next: エメラス工房');
  });

  it('後続のゲームを中止するとその行が消え後の予定が繰り上がる', async () => {
    using world = createScenarioWorld(fixture);
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(1000);
    const tsuki = game(world, 'カナン諸島');
    const umi = game(world, 'エメラス工房');

    await world.success('schedule:skip', { gameId: tsuki.id });
    await world.advance(1000);

    const screen = waiting(world);
    const tsukiUpcomingRow = screen.queryByTestId(`upcoming-item-${tsuki.id}`);
    const umiUpcomingRow = within(screen.getByTestId(`upcoming-item-${umi.id}`));
    expect(tsukiUpcomingRow).toBeNull();
    expect(umiUpcomingRow.getByTestId(`upcoming-time-${umi.id}`).textContent).toBe('12:20 ~');
  });

  it('予備を差し込んで戻すと予定時刻とプールが元に戻る', async () => {
    using world = createScenarioWorld(fixture);
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(1000);
    const backup = game(world, '封印の洞窟');
    const kaze = game(world, 'リモージュ');
    const before = world.replicant('liveSchedule').value;

    await world.success('schedule:insertBackup', { gameId: backup.id, position: 1 });
    await world.advance(1000);

    const backupEntry = scheduleEntry(world, '封印の洞窟');
    const screen = waiting(world);
    const kazeUpcomingRow = within(screen.getByTestId(`upcoming-item-${kaze.id}`));
    expect(backupEntry.isBackup).toBe(true);
    expect(screen.getByTestId('next-game-title').textContent).toBe('封印の洞窟');
    expect(screen.getByTestId('next-game-category').textContent).toBe('100%　Runner:テラ');
    expect(kazeUpcomingRow.getByTestId(`upcoming-time-${kaze.id}`).textContent).toBe('12:20 ~');
    cleanup();

    await world.success('schedule:returnBackup', { gameId: backup.id });
    await world.advance(1000);

    const returnedSchedule = world.replicant('liveSchedule').value;
    const returnedBackupEntry = returnedSchedule?.entries.find((entry) => entry.gameId === backup.id);
    const returnedBackup = game(world, '封印の洞窟');
    const kazeEntry = scheduleEntry(world, 'リモージュ');
    const returnedScreen = waiting(world);
    expect(returnedBackupEntry).toBeUndefined();
    expect(returnedBackup.category).toBe('100%');
    expect(returnedSchedule).toEqual(before);
    expect(returnedScreen.getByTestId('next-game-title').textContent).toBe('リモージュ');
    expect(kazeEntry.scheduledStartTime).toBe('2026-06-21T02:10:00.000Z');
  });

  it('引継ぎ後に未開始のゲームの予定時間を後続と予備の時刻に反映する', async () => {
    using world = createScenarioWorld(fixture);
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(1000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    await reflectNextGame(world, 'レダ族の集落');
    await world.advance(1000);

    const current = scheduleEntry(world, 'リモージュ');
    const next = scheduleEntry(world, 'カナン諸島');
    expect(current.status).toBe('current');
    expect(current.actualStartTime).toBeUndefined();
    expect(current.scheduledStartTime).toBe('2026-06-21T01:10:01.000Z');
    expect(next.scheduledStartTime).toBe('2026-06-21T02:20:01.000Z');

    const backup = game(world, '封印の洞窟');
    await world.success('schedule:insertBackup', { gameId: backup.id, position: 2 });
    await world.advance(1000);

    expect(scheduleEntry(world, '封印の洞窟').scheduledStartTime).toBe('2026-06-21T02:20:01.000Z');
    expect(scheduleEntry(world, 'カナン諸島').scheduledStartTime).toBe('2026-06-21T03:30:01.000Z');
  });

  it('未開始の現在ゲームを中止すると次のゲームから完了時刻を起点に予定を組み直す', async () => {
    using world = createScenarioWorld(fixture);
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(1000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    await reflectNextGame(world, 'レダ族の集落');
    await world.advance(1000);

    await world.success('schedule:skip', { gameId: game(world, 'リモージュ').id });
    await world.advance(1000);

    expect(scheduleEntry(world, 'カナン諸島').status).toBe('current');
    expect(scheduleEntry(world, 'エメラス工房').scheduledStartTime).toBe('2026-06-21T02:20:01.000Z');
  });

  it('予備でない予定や開始済みの予備は戻せず予定が変わらない', async () => {
    using world = createScenarioWorld(fixture);
    await importMaster(world);
    const before = world.replicant('liveSchedule').value;
    const kaze = game(world, 'リモージュ');
    const backup = game(world, '封印の洞窟');

    const scheduledError = await world.errorCode('schedule:returnBackup', { gameId: kaze.id });

    const afterRejectedReturn = world.replicant('liveSchedule').value;
    expect(scheduledError).toBe('VALIDATION');
    expect(afterRejectedReturn).toEqual(before);

    await world.success('schedule:insertBackup', { gameId: backup.id, position: 1 });
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(1000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    await reflectNextGame(world, 'レダ族の集落');
    await startRunner(world, '封印の洞窟', 'テラ');
    const started = world.replicant('liveSchedule').value;

    const startedError = await world.errorCode('schedule:returnBackup', { gameId: backup.id });

    const afterRejectedStartedReturn = world.replicant('liveSchedule').value;
    expect(startedError).toBe('VALIDATION');
    expect(afterRejectedStartedReturn).toEqual(started);
  });

  it('後続の準備時間を変更すると待機画面の開始時刻が再計算される', async () => {
    using world = createScenarioWorld(fixture);
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(1000);
    const tsuki = game(world, 'カナン諸島');
    const umi = game(world, 'エメラス工房');

    await world.success('schedule:overridePlan', {
      gameId: tsuki.id,
      prepTimeSeconds: 1800,
    });
    await world.advance(1000);

    const screen = waiting(world);
    const tsukiUpcomingRow = within(screen.getByTestId(`upcoming-item-${tsuki.id}`));
    const umiUpcomingRow = within(screen.getByTestId(`upcoming-item-${umi.id}`));
    expect(screen.getByTestId('next-game-title').textContent).toBe('リモージュ');
    expect(tsukiUpcomingRow.getByTestId(`upcoming-title-${tsuki.id}`).textContent).toBe('カナン諸島');
    expect(tsukiUpcomingRow.getByTestId(`upcoming-time-${tsuki.id}`).textContent).toBe('12:40 ~');
    expect(umiUpcomingRow.getByTestId(`upcoming-title-${umi.id}`).textContent).toBe('エメラス工房');
    expect(umiUpcomingRow.getByTestId(`upcoming-time-${umi.id}`).textContent).toBe('13:50 ~');
  });

  it('進行中の差分取込で未開始の予定が更新されタイマーは進み続ける', async () => {
    using world = createScenarioWorld(fixture);
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    await reflectNextGame(world, 'レダ族の集落');
    await startRunner(world, 'リモージュ', 'ドギ');
    await world.advance(5000);
    const hoshiEntryBeforeImport = scheduleEntry(world, 'レダ族の集落');

    world.setMaster(masterFromRows([
      gameRow({ title: 'オープニング', runners: '', time: '2026/06/21 09:50' }),
      gameRow({ title: 'レダ族の集落', runners: 'アドル', time: '2026/06/21 10:00', prep: '0:40' }),
      gameRow({ title: 'リモージュ', runners: 'ドギ', time: '2026/06/21 11:10', prep: '0:40' }),
      tsukiRow,
      gameRow({ title: 'エメラス工房', runners: 'イーシャ', time: '2026/06/21 13:30', prep: '0:30' }),
      backupRow,
      gameRow({ title: 'アルマの試練', runners: 'ラドック', time: '2026/06/21 14:40' }),
      endingRow('2026/06/21 15:50'),
    ]));
    const ack = await world.send('master:import', { mode: 'diff' });
    await world.advance(2000);

    expect(ack).toMatchObject({
      success: true,
      data: {
        mode: 'diff',
        importedCount: 6,
        breakdown: {
          added: 1,
          updated: 3,
          skipped: 2,
        },
        scheduleCount: 5,
        backupCount: 1,
        warnings: [
          {
            rowNumber: 2,
            title: 'オープニング',
            reason: '走者(role=runner)が少なくとも1人必要です',
          },
        ],
      },
    });
    const hoshi = game(world, 'レダ族の集落');
    const kaze = game(world, 'リモージュ');
    const umi = game(world, 'エメラス工房');
    const sora = game(world, 'アルマの試練');
    const hoshiEntry = scheduleEntry(world, 'レダ族の集落');
    const kazeEntry = scheduleEntry(world, 'リモージュ');
    const tsukiEntry = scheduleEntry(world, 'カナン諸島');
    const umiEntry = scheduleEntry(world, 'エメラス工房');
    const soraEntry = scheduleEntry(world, 'アルマの試練');
    const timer = world.replicant('timerDisplay').value;
    const ending = world.replicant('scheduleEnding').value;
    const schedule = world.replicant('liveSchedule').value;
    expect(hoshi.defaultPrepSeconds).toBe(2400);
    expect(kaze.defaultPrepSeconds).toBe(2400);
    expect(hoshiEntry.status).toBe('finished');
    expect(hoshiEntry.prepTimeSeconds).toBe(600);
    expect(hoshiEntry).toEqual(hoshiEntryBeforeImport);
    expect(kazeEntry.status).toBe('current');
    expect(kazeEntry.prepTimeSeconds).toBe(600);
    expect(tsukiEntry.prepTimeSeconds).toBe(600);
    expect(umiEntry.prepTimeSeconds).toBe(1800);
    expect(soraEntry.status).toBe('scheduled');
    expect(timer?.elapsedSeconds).toBe(7);
    expect(ending).toMatchObject({
      title: 'エンディング',
      scheduledTime: '2026-06-21T06:50:00.000Z',
    });
    expect(schedule?.entries).toHaveLength(5);
    const screen = waiting(world);
    const umiUpcomingRow = within(screen.getByTestId(`upcoming-item-${umi.id}`));
    const soraUpcomingRow = within(screen.getByTestId(`upcoming-item-${sora.id}`));
    expect(screen.getByTestId('next-game-title').textContent).toBe('カナン諸島');
    expect(umiUpcomingRow.getByTestId(`upcoming-title-${umi.id}`).textContent).toBe('エメラス工房');
    expect(umiUpcomingRow.getByTestId(`upcoming-time-${umi.id}`).textContent).toBe('12:40 ~');
    expect(soraUpcomingRow.getByTestId(`upcoming-title-${sora.id}`).textContent).toBe('アルマの試練');
    expect(soraUpcomingRow.getByTestId(`upcoming-time-${sora.id}`).textContent).toBe('13:50 ~');
  });

  it('予定時間の誤入力は警告だけを通知し、予定行と未配置予備を保つ', async () => {
    using world = createScenarioWorld(fixture);
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    const tsuki = game(world, 'カナン諸島');
    const backup = game(world, '封印の洞窟');
    world.setMaster(masterFromRows([
      hoshiRow,
      kazeRow,
      gameRow({
        title: 'カナン諸島',
        runners: 'オルハ',
        time: '2026/06/21 12:20',
        estimate: '1:xx',
        prep: '0:30',
      }),
      umiRow,
      gameRow({
        title: '封印の洞窟',
        runners: 'テラ',
        time: '',
        category: '100%',
        backup: true,
        estimate: '1:xx',
      }),
      dayOfChangesEndingRow,
    ]));

    const ack = await world.send('master:import', { mode: 'diff' });
    await world.advance(2000);

    expect(ack).toMatchObject({
      success: true,
      data: {
        removedTitles: [],
        warnings: [
          {
            rowNumber: 4,
            title: 'カナン諸島',
            reason: '予定時間の解析に失敗: 時間形式が不正です: 1:xx',
          },
          {
            rowNumber: 6,
            title: '封印の洞窟',
            reason: '予定時間の解析に失敗: 時間形式が不正です: 1:xx',
          },
        ],
      },
    });
    expect(scheduleEntry(world, 'カナン諸島').status).toBe('scheduled');
    expect(game(world, 'カナン諸島')).toEqual(tsuki);
    expect(game(world, '封印の洞窟')).toEqual(backup);
    const schedule = world.replicant('liveSchedule').value;
    expect(schedule?.entries.some((entry) => entry.gameId === backup.id)).toBe(false);
    const screen = waiting(world);
    const tsukiUpcomingRow = within(screen.getByTestId(`upcoming-item-${tsuki.id}`));
    expect(tsukiUpcomingRow.getByTestId(`upcoming-title-${tsuki.id}`).textContent).toBe('カナン諸島');
    expect(tsukiUpcomingRow.getByTestId(`upcoming-time-${tsuki.id}`).textContent).toBe('12:20 ~');
  });

  it('シートから消えた未開始予定を中止し新しいタイトルを追加する', async () => {
    using world = createScenarioWorld(fixture);
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    await reflectNextGame(world, 'レダ族の集落');
    await startRunner(world, 'リモージュ', 'ドギ');
    await world.advance(5000);
    const finished = scheduleEntry(world, 'レダ族の集落');
    const running = scheduleEntry(world, 'リモージュ');
    const oldMoon = game(world, 'カナン諸島');
    const sea = game(world, 'エメラス工房');
    const renamedMoonRow = gameRow({
      title: 'カナンの大渦',
      runners: 'オルハ',
      time: '2026/06/21 12:20',
    });
    const skyRow = gameRow({
      title: 'アルマの試練',
      runners: 'ラドック',
      time: '2026/06/21 13:30',
    });
    world.setMaster(masterFromRows([
      hoshiRow,
      kazeRow,
      renamedMoonRow,
      skyRow,
      backupRow,
      dayOfChangesEndingRow,
    ]));

    const ack = await world.send('master:import', { mode: 'diff' });
    await world.advance(2000);

    expect(ack).toMatchObject({
      success: true,
      data: { removedTitles: ['カナン諸島', 'エメラス工房'] },
    });
    expect(scheduleEntry(world, 'レダ族の集落')).toEqual(finished);
    expect(scheduleEntry(world, 'リモージュ')).toEqual(running);
    expect(world.replicant('timerDisplay').value?.elapsedSeconds).toBe(7);
    const sky = game(world, 'アルマの試練');
    expect(scheduleEntry(world, 'カナンの大渦').scheduledStartTime).toBe('2026-06-21T02:10:05.000Z');
    const screen = waiting(world);
    expect(screen.queryByTestId(`upcoming-item-${oldMoon.id}`)).toBeNull();
    expect(screen.queryByTestId(`upcoming-item-${sea.id}`)).toBeNull();
    const nextRow = within(screen.getByTestId(`upcoming-item-${sky.id}`));
    expect(screen.getByTestId('next-game-title').textContent).toBe('カナンの大渦');
    expect(nextRow.getByTestId(`upcoming-time-${sky.id}`).textContent).toBe('12:20 ~');
    expect(world.mirrors().at(-1)?.map((entry) => entry.gameTitle))
      .toEqual(['レダ族の集落', 'リモージュ', 'カナンの大渦', 'アルマの試練']);
  });

  it('進行中の行がシートから消えても配信を続ける', async () => {
    using world = createScenarioWorld(fixture);
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(5000);
    const running = scheduleEntry(world, 'レダ族の集落');
    world.setMaster(masterFromRows([kazeRow, tsukiRow, umiRow, backupRow, dayOfChangesEndingRow]));

    const ack = await world.send('master:import', { mode: 'diff' });
    await world.advance(2000);

    expect(ack).toMatchObject({ success: true, data: { removedTitles: [] } });
    expect(scheduleEntry(world, 'レダ族の集落')).toEqual(running);
    expect(world.replicant('timerDisplay').value?.elapsedSeconds).toBe(7);
    const screen = single(world);
    expect(screen.getByTestId('single-game-title').textContent).toBe('レダ族の集落');
    expect(world.mirrors().at(-1)?.map((entry) => entry.gameTitle)).toContain('レダ族の集落');
  });

  it('走者とカテゴリのないオープニング行は警告も取込もされない', async () => {
    using world = createScenarioWorld(fixture);
    world.setMaster(masterFromRows([
      gameRow({ title: 'オープニング', runners: '', category: '', time: '2026/06/21 09:50' }),
      ...rows,
    ]));

    const ack = await world.send('master:import', { mode: 'replace' });

    expect(ack).toMatchObject({
      success: true,
      data: {
        importedCount: 5,
        scheduleCount: 4,
        backupCount: 1,
        breakdown: {
          added: 5,
          updated: 0,
          skipped: 0,
        },
        warnings: [],
      },
    });
    const catalog = world.replicant('gameCatalog').value;
    const catalogTitles = catalog?.games.map((entry) => entry.title);
    const schedule = world.replicant('liveSchedule').value;
    const scheduledGameIds = schedule?.entries.map((entry) => entry.gameId);
    const expectedGameIds = ['レダ族の集落', 'リモージュ', 'カナン諸島', 'エメラス工房']
      .map((title) => game(world, title).id);
    expect(catalogTitles).toEqual([
      'レダ族の集落',
      'リモージュ',
      'カナン諸島',
      'エメラス工房',
      '封印の洞窟',
    ]);
    expect(scheduledGameIds).toEqual(expectedGameIds);
  });
});
