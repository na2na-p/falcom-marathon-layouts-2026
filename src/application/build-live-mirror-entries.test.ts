import { describe, expect, it } from 'vitest';

import { buildLiveMirrorEntries } from '@/application/build-live-mirror-entries';
import type { CurrentRunAnchor } from '@/application/live-mirror-start-time-projection';
import type { CreateGameParams } from '@/domain/game/game';
import { Game } from '@/domain/game/game';
import { GameCatalog } from '@/domain/game/game-catalog';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import { isOk } from '@/domain/shared/result';

// Game.create を直接叩く生成ヘルパ。タイトルが射影に出ることだけ検証したいため最小プロフィール固定。
const makeGame = (id: string, title: string, overrides: Partial<CreateGameParams> = {}): Game => {
  const result = Game.create({
    id,
    title,
    estimateSeconds: 20 * 60,
    defaultPrepSeconds: 60,
    performers: [{ id: `${id}-p1`, displayName: 'R', role: 'runner' }],
    ...overrides,
  });
  if (!isOk(result)) throw new Error('テスト前提崩れ: Game.create 失敗');
  return result.data;
};

const makeCatalog = (games: readonly Game[]): GameCatalog => {
  const result = GameCatalog.create(games);
  if (!isOk(result)) throw new Error('テスト前提崩れ: GameCatalog.create 失敗');
  return result.data;
};

describe('buildLiveMirrorEntries', () => {
  it('LiveSchedule の entries を順序保持で整形し、catalog からタイトル/カテゴリ/機種/走者(runner のみ)を射影する', () => {
    const schedule = LiveSchedule.create({
      entries: [
        {
          gameId: 'g-1',
          status: 'scheduled',
          scheduledStartTime: '2026-06-21T10:00:00.000Z',
        },
        {
          gameId: 'g-2',
          status: 'scheduled',
          scheduledStartTime: '2026-06-21T11:00:00.000Z',
        },
      ],
    });
    if (!isOk(schedule)) throw new Error('テスト前提崩れ');
    const catalog = makeCatalog([
      makeGame('g-1', 'タイトル1', {
        category: 'Any%',
        platform: 'PS5',
        performers: [
          { id: 'g-1-p1', displayName: '走者甲', role: 'runner' },
          { id: 'g-1-p2', displayName: '走者乙', role: 'runner' },
          { id: 'g-1-p3', displayName: '解説丙', role: 'commentator' },
        ],
      }),
      makeGame('g-2', 'タイトル2'),
    ]);

    const rows = buildLiveMirrorEntries(schedule.data, catalog, undefined);

    expect(rows).toHaveLength(2);
    // scheduled は ProgressEntry の予定時刻(override > 既定値)を採る。表示情報は catalog 経由。
    // 走者は role=runner のみを順序保持で採り、解説(commentator)は除外する。
    expect(rows[0]).toEqual({
      startTime: '2026-06-21T10:00:00.000Z',
      gameTitle: 'タイトル1',
      category: 'Any%',
      runnerNames: ['走者甲', '走者乙'],
      platform: 'PS5',
      estimateSeconds: 20 * 60,
    });
    // category/platform 未設定の Game は空文字に倒す。走者は既定プロフィールの 1 名。
    expect(rows[1]).toEqual({
      startTime: '2026-06-21T11:00:00.000Z',
      gameTitle: 'タイトル2',
      category: '',
      runnerNames: ['R'],
      platform: '',
      estimateSeconds: 20 * 60,
    });
  });

  it('終幕待ちの枠は予定時刻へ戻さず保持済みの実開始時刻を公開する', () => {
    const schedule = LiveSchedule.create({
      entries: [{
        gameId: 'g-1', status: 'closing',
        scheduledStartTime: '2026-06-21T10:00:00.000Z',
        actualStartTime: '2026-06-21T10:05:00.000Z',
      }],
    });
    if (!isOk(schedule)) throw new Error('テスト前提崩れ');

    const rows = buildLiveMirrorEntries(schedule.data, makeCatalog([]), undefined);

    expect(rows[0]?.startTime).toBe('2026-06-21T10:05:00.000Z');
  });

  it('scheduled は override が存在すれば override を優先採用する', () => {
    const schedule = LiveSchedule.create({
      entries: [
        {
          gameId: 'g-1',
          status: 'scheduled',
          scheduledStartTime: '2026-06-21T10:00:00.000Z',
          overrideScheduledTime: '2026-06-21T10:30:00.000Z',
        },
      ],
    });
    if (!isOk(schedule)) throw new Error('テスト前提崩れ');
    const catalog = makeCatalog([makeGame('g-1', 'タイトル1')]);

    const rows = buildLiveMirrorEntries(schedule.data, catalog, undefined);

    expect(rows[0]?.startTime).toBe('2026-06-21T10:30:00.000Z');
  });

  it('current は Run.anchor.actualStartTime を採用する(同一 gameId 一致時)', () => {
    const schedule = LiveSchedule.create({
      entries: [
        {
          gameId: 'g-1',
          status: 'current',
          scheduledStartTime: '2026-06-21T10:00:00.000Z',
        },
      ],
    });
    if (!isOk(schedule)) throw new Error('テスト前提崩れ');
    const catalog = makeCatalog([makeGame('g-1', 'タイトル1')]);
    const currentRun: CurrentRunAnchor = {
      gameId: 'g-1',
      actualStartTime: '2026-06-21T10:05:00.000Z',
    };

    const rows = buildLiveMirrorEntries(schedule.data, catalog, currentRun);

    // current の startTime は anchor(実開始)を採り、scheduled の予定時刻には倒さない。
    expect(rows[0]?.startTime).toBe('2026-06-21T10:05:00.000Z');
  });

  it('current で Run.anchor が未指定 / gameId 不一致なら開始予定時刻へ倒す(実開始未確定)', () => {
    const schedule = LiveSchedule.create({
      entries: [
        {
          gameId: 'g-1',
          status: 'current',
          scheduledStartTime: '2026-06-21T10:00:00.000Z',
        },
      ],
    });
    if (!isOk(schedule)) throw new Error('テスト前提崩れ');
    const catalog = makeCatalog([makeGame('g-1', 'タイトル1')]);

    // anchor 未指定(タイマー未開始)は実開始未確定として予定時刻へ fallback する。
    expect(
      buildLiveMirrorEntries(schedule.data, catalog, undefined)[0]?.startTime,
    ).toBe('2026-06-21T10:00:00.000Z');
    // gameId 不一致(別ゲーム計測中の異常状態)も実開始未確定として予定時刻へ fallback する。
    const mismatched: CurrentRunAnchor = {
      gameId: 'other-game',
      actualStartTime: '2026-06-21T10:05:00.000Z',
    };
    expect(
      buildLiveMirrorEntries(schedule.data, catalog, mismatched)[0]?.startTime,
    ).toBe('2026-06-21T10:00:00.000Z');
  });

  it('current で実開始未確定なら予定時刻の override を優先して倒す', () => {
    const schedule = LiveSchedule.create({
      entries: [
        {
          gameId: 'g-1',
          status: 'current',
          scheduledStartTime: '2026-06-21T10:00:00.000Z',
          overrideScheduledTime: '2026-06-21T10:30:00.000Z',
        },
      ],
    });
    if (!isOk(schedule)) throw new Error('テスト前提崩れ');
    const catalog = makeCatalog([makeGame('g-1', 'タイトル1')]);

    expect(
      buildLiveMirrorEntries(schedule.data, catalog, undefined)[0]?.startTime,
    ).toBe('2026-06-21T10:30:00.000Z');
  });

  it('finished は ProgressEntry.actualStartTime(完了に吸収済)を採用する', () => {
    const schedule = LiveSchedule.create({
      entries: [
        {
          gameId: 'g-1',
          status: 'finished',
          actualStartTime: '2026-06-21T09:00:00.000Z',
          finalElapsedSeconds: 1800,
          runnerResults: [{ performerId: 'p-1', finishTimeSeconds: 1800 }],
        },
      ],
    });
    if (!isOk(schedule)) throw new Error('テスト前提崩れ');
    const catalog = makeCatalog([makeGame('g-1', 'タイトル1')]);

    const rows = buildLiveMirrorEntries(schedule.data, catalog, undefined);

    // finished は完了に吸収済の実開始時刻を採り、completedElapsedSeconds 列は持たない(関心: 次がいつ始まるか)。
    expect(rows[0]?.startTime).toBe('2026-06-21T09:00:00.000Z');
    expect(rows[0]).not.toHaveProperty('completedElapsedSeconds');
    expect(rows[0]).not.toHaveProperty('actualStartTime');
    expect(rows[0]).not.toHaveProperty('gameId');
  });

  it('cancelled は出力せず、残りの entry の順序を保つ', () => {
    const schedule = LiveSchedule.create({
      entries: [
        { gameId: 'g-1', status: 'scheduled' },
        { gameId: 'g-2', status: 'cancelled' },
        { gameId: 'g-3', status: 'scheduled' },
      ],
    });
    if (!isOk(schedule)) throw new Error('テスト前提崩れ');
    const catalog = makeCatalog([
      makeGame('g-1', 'タイトル1'),
      makeGame('g-2', 'タイトル2'),
      makeGame('g-3', 'タイトル3'),
    ]);

    const rows = buildLiveMirrorEntries(schedule.data, catalog, undefined);
    expect(rows.map((row) => row.gameTitle)).toEqual(['タイトル1', 'タイトル3']);
  });

  it('unskip 後の cancelled entry は次の mirror build に再び含まれる', () => {
    const schedule = LiveSchedule.create({
      entries: [{ gameId: 'g-1', status: 'cancelled' }],
    });
    if (!isOk(schedule)) throw new Error('テスト前提崩れ');
    const catalog = makeCatalog([makeGame('g-1', 'タイトル1')]);

    const cancelledRows = buildLiveMirrorEntries(schedule.data, catalog, undefined);
    const unskipped = schedule.data.unskip('g-1');
    if (!isOk(unskipped)) throw new Error('テスト前提崩れ');

    expect(cancelledRows).toEqual([]);
    expect(
      buildLiveMirrorEntries(unskipped.data, catalog, undefined).map((row) => row.gameTitle),
    ).toEqual(['タイトル1']);
  });

  it('catalog に未登録の gameId はタイトルを空文字で埋める(書出しは止めない)', () => {
    const schedule = LiveSchedule.create({
      entries: [{ gameId: 'g-unknown', status: 'scheduled' }],
    });
    if (!isOk(schedule)) throw new Error('テスト前提崩れ');
    const catalog = makeCatalog([makeGame('g-1', 'タイトル1')]);

    const rows = buildLiveMirrorEntries(schedule.data, catalog, undefined);
    expect(rows[0]?.gameTitle).toBe('');
  });

  it('catalog に未登録の gameId は予定時間を 0 で埋める(タイトル未解決と対称)', () => {
    const schedule = LiveSchedule.create({
      entries: [{ gameId: 'g-unknown', status: 'scheduled' }],
    });
    if (!isOk(schedule)) throw new Error('テスト前提崩れ');
    const catalog = makeCatalog([makeGame('g-1', 'タイトル1')]);

    const rows = buildLiveMirrorEntries(schedule.data, catalog, undefined);
    expect(rows[0]?.estimateSeconds).toBe(0);
  });

  it('catalog に未登録の gameId はカテゴリ/機種を空文字・走者を空配列で埋める(タイトル未解決と対称)', () => {
    const schedule = LiveSchedule.create({
      entries: [{ gameId: 'g-unknown', status: 'scheduled' }],
    });
    if (!isOk(schedule)) throw new Error('テスト前提崩れ');
    const catalog = makeCatalog([makeGame('g-1', 'タイトル1')]);

    const rows = buildLiveMirrorEntries(schedule.data, catalog, undefined);
    // 未解決行は空セル相当(空文字・空配列)。
    expect(rows[0]?.category).toBe('');
    expect(rows[0]?.platform).toBe('');
    expect(rows[0]?.runnerNames).toEqual([]);
  });

  it('catalog に登録済みの gameId は予定時間(秒)を射影する', () => {
    const schedule = LiveSchedule.create({
      entries: [{ gameId: 'g-1', status: 'scheduled' }],
    });
    if (!isOk(schedule)) throw new Error('テスト前提崩れ');
    const catalog = makeCatalog([
      makeGame('g-1', 'タイトル1', { estimateSeconds: 45 * 60 }),
    ]);

    const rows = buildLiveMirrorEntries(schedule.data, catalog, undefined);
    expect(rows[0]?.estimateSeconds).toBe(45 * 60);
  });
});
