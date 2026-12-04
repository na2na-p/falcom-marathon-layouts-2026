
import { describe, expect, it } from 'vitest';

import type { CreateGameParams } from '@/domain/game/game';
import { Game } from '@/domain/game/game';
import type { GameId } from '@/domain/game/game-id';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import {
  type GameLookup,
  type RunLookup,
} from '@/domain/progress/planned-start-recalculation';
import type { RunDTO } from '@/domain/run/run';
import { Run } from '@/domain/run/run';
import { isOk } from '@/domain/shared/result';
import type { WallClockTime } from '@/domain/time/wall-clock-time';
import { createWallClockTime } from '@/domain/time/wall-clock-time';

type CreateLiveScheduleParams =
  Parameters<typeof LiveSchedule.create>[0];

// 解釈可能な ISO 8601(タイムゾーン付き)。テストの基準時刻は JST 固定で再現性を保つ。
const t = (iso: string): WallClockTime => {
  const result = createWallClockTime(iso);
  if (!isOk(result)) throw new Error(`テスト前提の WallClockTime 構築に失敗: ${iso}`);
  return result.data;
};

const buildSchedule = (params: CreateLiveScheduleParams): LiveSchedule => {
  const result = LiveSchedule.create(params);
  if (!isOk(result)) {
    throw new Error(`テスト前提の LiveSchedule 構築に失敗: ${result.error.message}`);
  }
  return result.data;
};

const buildGame = (overrides: Partial<CreateGameParams> & { id: string }): Game => {
  const result = Game.create({
    title: `タイトル(${overrides.id})`,
    estimateSeconds: 30 * 60,
    defaultPrepSeconds: 10 * 60,
    performers: [
      {
        id: `${overrides.id}-p1`,
        displayName: 'P1',
        role: 'runner',
      },
    ],
    ...overrides,
  });
  if (!isOk(result)) {
    throw new Error(`テスト前提の Game 構築に失敗: ${result.error.message}`);
  }
  return result.data;
};

// gameId → Game マップを単純な関数 lookup に変換する。
const gameLookupOf = (games: readonly Game[]): GameLookup => {
  const map = new Map<string, Game>(games.map((g) => [g.id, g]));
  return (gameId: GameId) => map.get(gameId);
};

// gameId → Run マップを単純な関数 lookup に変換する。
const runLookupOf = (runs: readonly Run[]): RunLookup => {
  const map = new Map<string, Run>(runs.map((r) => [r.gameId, r]));
  return (gameId: GameId) => map.get(gameId);
};

// 完了 Run(全走者確定) を DTO 経由で構築する(集約 API は anchor を now 引数から取るため、
// 任意の actualStartTime を指定したいテストでは reconstruct を使う)。
const buildFinishedRun = (params: {
  readonly gameId: string;
  readonly actualStartTime: string;
  readonly runners: readonly { readonly performerId: string; readonly finishTimeSeconds: number }[];
}): Run => {
  const dto: RunDTO = {
    gameId: params.gameId,
    anchor: { actualStartTime: params.actualStartTime },
    correctionOffsetSeconds: 0,
    runnerStates: params.runners.map((r) => ({
      performerId: r.performerId,
      status: 'finished', pausedAccumulationSeconds: 0,
      finishTimeSeconds: r.finishTimeSeconds,
    })),
  };
  const result = Run.reconstruct(dto);
  if (!isOk(result)) throw new Error('テスト前提崩れ: Run.reconstruct 失敗');
  return result.data;
};

// 走行中 Run(アンカーありかつ計測中)を DTO 経由で構築する。
const buildRunningRun = (params: {
  readonly gameId: string;
  readonly actualStartTime: string;
  readonly runnerIds: readonly string[];
}): Run => {
  const dto: RunDTO = {
    gameId: params.gameId,
    anchor: { actualStartTime: params.actualStartTime },
    correctionOffsetSeconds: 0,
    runnerStates: params.runnerIds.map((id) => ({
      performerId: id,
      status: 'running', pausedAccumulationSeconds: 0,
    })),
  };
  const result = Run.reconstruct(dto);
  if (!isOk(result)) throw new Error('テスト前提崩れ: Run.reconstruct 失敗');
  return result.data;
};

describe('ScheduledStartTimeCalculator', () => {
  describe('recalculate', () => {
    describe('cancelled エントリ', () => {
      it('計算対象外として scheduledStartTime をそのまま保持し prevCompletionAt を継承する', () => {
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-seed', status: 'finished',
              actualStartTime: '2026-06-21T09:00:00+09:00',
              completedAt: '2026-06-21T09:30:00+09:00',
            },
            {
              gameId: 'g-cancelled',
              status: 'cancelled',
              scheduledStartTime: '2026-06-21T10:00:00+09:00',
            },
            {
              gameId: 'g-after',
              status: 'scheduled',
              scheduledStartTime: '2026-06-21T11:00:00+09:00',
              prepTimeSeconds: 600,
            },
          ],
        });
        const games = [buildGame({ id: 'g-cancelled' }), buildGame({ id: 'g-after' })];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T09:00:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        expect(entries[1]?.scheduledStartTime).toBe('2026-06-21T10:00:00+09:00');
        expect(entries[1]?.status).toBe('cancelled');
        expect(entries[2]?.scheduledStartTime).toBe('2026-06-21T00:40:00.000Z');
        expect(result.data.warnings).toEqual([]);
      });
    });

    describe('finished エントリ', () => {
      it('一時停止を含む完了は吸収済み completedAt を seed にする(ゲーム経過からの逆算より遅い壁時計値)', () => {
        // g-finished のアンカー=10:00、走者2人の finishTime は 25分/30分(ゲーム経過=一時停止除外)。
        // 走行中に 5 分停止したため壁時計の完了瞬間 completedAt=10:35(アンカー+max(finishTime)=10:30 より後)。
        // g-next の seed = completedAt(10:35) + g-next 自身の prepTime(5分) = 10:40。
        // ゲーム経過からの逆算(10:30)ではなく壁時計 completedAt(10:35)を起点にすることを固定する。
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-finished',
              status: 'finished',
              actualStartTime: '2026-06-21T10:00:00+09:00',
              completedAt: '2026-06-21T10:35:00+09:00',
              prepTimeSeconds: 10 * 60,
              runnerResults: [
                { performerId: 'p1', finishTimeSeconds: 25 * 60 },
                { performerId: 'p2', finishTimeSeconds: 30 * 60 },
              ],
            },
            {
              gameId: 'g-next',
              status: 'scheduled',
              prepTimeSeconds: 5 * 60,
            },
          ],
        });
        const runs = [
          buildFinishedRun({
            gameId: 'g-finished',
            actualStartTime: '2026-06-21T10:00:00+09:00',
            runners: [
              { performerId: 'p1', finishTimeSeconds: 25 * 60 },
              { performerId: 'p2', finishTimeSeconds: 30 * 60 },
            ],
          }),
        ];
        const games = [
          buildGame({ id: 'g-finished', estimateSeconds: 25 * 60 }),
          buildGame({ id: 'g-next', estimateSeconds: 30 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf(runs),
          gameLookupOf(games),
          t('2026-06-21T10:40:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        // 10:40 を ISO 化(toISOString は UTC 表現)。
        expect(entries[1]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:40:00+09:00').toISOString(),
        );
        expect(result.data.warnings).toEqual([]);
      });

      it('completedAt 不在の finished は警告を出し、連鎖を切って後続の開始予定時刻を維持する', () => {
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-seed',
              status: 'finished',
              actualStartTime: '2026-06-21T09:00:00+09:00',
              completedAt: '2026-06-21T09:30:00+09:00',
            },
            {
              gameId: 'g-finished',
              status: 'finished',
              actualStartTime: '2026-06-21T10:00:00+09:00',
              prepTimeSeconds: 10 * 60,
              finalElapsedSeconds: 25 * 60,
              runnerResults: [
                { performerId: 'p1', finishTimeSeconds: 25 * 60 },
              ],
            },
            {
              gameId: 'g-next',
              status: 'scheduled',
              scheduledStartTime: '2026-06-21T11:00:00+09:00',
              prepTimeSeconds: 5 * 60,
            },
          ],
        });
        const games = [
          buildGame({ id: 'g-finished' }),
          buildGame({ id: 'g-next' }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T10:30:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        expect(result.data.warnings.length).toBeGreaterThan(0);
        expect(result.data.warnings[0]).toContain('g-finished');
        expect(result.data.warnings[0]).toContain('completedAt');
        const entries = result.data.schedule.toSnapshot().entries;
        expect(entries[2]?.scheduledStartTime).toBe('2026-06-21T11:00:00+09:00');
      });

      it('advance で Run が破棄された後でも finished entry の吸収済み completedAt から後続を当日系列で再計算する', () => {
        // 計測の破棄後も予定列を維持するため、吸収済みの完了日時を起点にする。
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-finished',
              status: 'finished',
              actualStartTime: '2026-06-28T11:11:00+09:00',
              completedAt: '2026-06-28T11:41:00+09:00',
              prepTimeSeconds: 10 * 60,
              finalElapsedSeconds: 30 * 60,
              runnerResults: [
                { performerId: 'p1', finishTimeSeconds: 30 * 60 },
              ],
            },
            {
              gameId: 'g-next',
              status: 'scheduled',
              // 古い master 由来の値。再計算で当日に書き換えられる対象。
              scheduledStartTime: '2022-08-20T15:25:00+09:00',
              prepTimeSeconds: 5 * 60,
            },
            {
              gameId: 'g-next2',
              status: 'scheduled',
              scheduledStartTime: '2022-08-20T16:00:00+09:00',
              prepTimeSeconds: 5 * 60,
            },
          ],
        });
        const games = [
          buildGame({ id: 'g-finished', estimateSeconds: 25 * 60 }),
          buildGame({ id: 'g-next', estimateSeconds: 15 * 60 }),
          buildGame({ id: 'g-next2', estimateSeconds: 20 * 60 }),
        ];
        // Run は advance 時に破棄済み(runLookup は undefined を返す)。
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-28T11:45:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        // 当日系列に書き戻される(2022 が残ってはいけない)。
        expect(entries[1]?.scheduledStartTime).toBe(
          new Date('2026-06-28T11:46:00+09:00').toISOString(),
        );
        // 11:46 + 15(g-next EST) + g-next2 prep(5分) = 12:06
        expect(entries[2]?.scheduledStartTime).toBe(
          new Date('2026-06-28T12:06:00+09:00').toISOString(),
        );
        expect(result.data.warnings).toEqual([]);
      });
    });

    describe('closing エントリ', () => {
      it('closing entry は finished と同じく吸収された completedAt を起点に後続を計算する', () => {
        // 走者完走→markClosing で entry は completedAt を含む完了データを吸収する。
        // この間 advance はまだ行われず Run は残存しているが、計算は entry 側の完了データを基準とする
        // (Run 残存/破棄を計算ロジックが意識しない不変条件)。
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-closing',
              status: 'closing',
              actualStartTime: '2026-06-28T10:00:00+09:00',
              completedAt: '2026-06-28T10:25:00+09:00',
              prepTimeSeconds: 10 * 60,
              finalElapsedSeconds: 25 * 60,
              runnerResults: [
                { performerId: 'p1', finishTimeSeconds: 25 * 60 },
              ],
            },
            {
              gameId: 'g-next',
              status: 'scheduled',
              scheduledStartTime: '2022-08-20T10:00:00+09:00',
              prepTimeSeconds: 5 * 60,
            },
          ],
        });
        const games = [
          buildGame({ id: 'g-closing', estimateSeconds: 20 * 60 }),
          buildGame({ id: 'g-next', estimateSeconds: 30 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-28T10:30:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        // completedAt(10:25) + g-next 自身の prep(5分) = 10:30
        expect(entries[1]?.scheduledStartTime).toBe(
          new Date('2026-06-28T10:30:00+09:00').toISOString(),
        );
        expect(result.data.warnings).toEqual([]);
      });

      it('completedAt 不在の closing は警告を出し、連鎖を切って後続の開始予定時刻を維持する', () => {
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-seed',
              status: 'finished',
              actualStartTime: '2026-06-28T09:00:00+09:00',
              completedAt: '2026-06-28T09:30:00+09:00',
            },
            {
              gameId: 'g-closing',
              status: 'closing',
              actualStartTime: '2026-06-28T10:00:00+09:00',
              prepTimeSeconds: 10 * 60,
              finalElapsedSeconds: 25 * 60,
            },
            {
              gameId: 'g-next',
              status: 'scheduled',
              scheduledStartTime: '2026-06-28T11:00:00+09:00',
              prepTimeSeconds: 5 * 60,
            },
          ],
        });
        const games = [
          buildGame({ id: 'g-closing' }),
          buildGame({ id: 'g-next' }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-28T10:30:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        expect(result.data.warnings.length).toBeGreaterThan(0);
        expect(result.data.warnings[0]).toContain('g-closing');
        expect(result.data.warnings[0]).toContain('completedAt');
        const entries = result.data.schedule.toSnapshot().entries;
        expect(entries[2]?.scheduledStartTime).toBe('2026-06-28T11:00:00+09:00');
      });
    });

    describe('current エントリ', () => {
      it.each([
        { label: '準備時間あり', prepTimeSeconds: 300 },
        { label: '準備時間なし', prepTimeSeconds: undefined },
      ])(
        '未開始の現在ゲームは完了時刻のない完了枠を越えず自身の予定を基準にする（$label）',
        ({ prepTimeSeconds }) => {
          const schedule = buildSchedule({
            entries: [
              {
                gameId: 'g-seed', status: 'finished',
                actualStartTime: '2026-06-21T09:00:00+09:00',
                completedAt: '2026-06-21T09:30:00+09:00',
              },
              { gameId: 'g-cut', status: 'finished', actualStartTime: '2026-06-21T09:30:00+09:00' },
              {
                gameId: 'g-current', status: 'current',
                scheduledStartTime: '2026-06-21T11:00:00+09:00',
                ...(prepTimeSeconds === undefined ? {} : { prepTimeSeconds }),
              },
              { gameId: 'g-next', status: 'scheduled', prepTimeSeconds: 300 },
            ],
          });
          const games = [buildGame({ id: 'g-current' }), buildGame({ id: 'g-next' })];

          const result = schedule.recalculatePlannedStarts(
            runLookupOf([]), gameLookupOf(games), t('2026-06-21T10:00:00+09:00'),
          );

          expect(isOk(result)).toBe(true);
          if (!isOk(result)) return;
          expect(result.data.schedule.toSnapshot().entries[3]?.scheduledStartTime).toBe('2026-06-21T02:35:00.000Z');
          expect(result.data.warnings).toEqual([
            '完了エントリ g-cut の実完了時刻が取得できない(completedAt 不在)',
          ]);
        },
      );

      it.each([
        ['準備完了前', '2026-06-21T22:41:20+09:00', undefined, '2026-06-21T16:36:20.000Z'],
        ['準備完了後', '2026-06-21T22:41:21+09:00', undefined, '2026-06-21T16:36:21.000Z'],
        ['手動上書き', '2026-06-21T22:41:21+09:00', '2026-06-21T23:00:00+09:00', '2026-06-21T16:55:00.000Z'],
      ])('未開始の現在ゲームは%sの時刻から後続を計算する', (_label, now, override, expected) => {
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-finished', status: 'finished',
              actualStartTime: '2026-06-21T22:00:00+09:00',
              completedAt: '2026-06-21T22:31:20+09:00',
              runnerResults: [{ performerId: 'p1', finishTimeSeconds: 1880 }],
            },
            {
              gameId: 'g-current', status: 'current', prepTimeSeconds: 600,
              scheduledStartTime: '2026-06-22T04:00:00+09:00',
              ...(override === undefined ? {} : { overrideScheduledTime: override }),
            },
            { gameId: 'g-next', status: 'scheduled', prepTimeSeconds: 600 },
          ],
        });
        const games = [buildGame({ id: 'g-current', estimateSeconds: 9900 }), buildGame({ id: 'g-next' })];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]), gameLookupOf(games), t(now));
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        expect(result.data.schedule.toSnapshot().entries[2]?.scheduledStartTime).toBe(expected);
        expect(result.data.warnings).toEqual([]);
      });

      it('途中の予定に切り替えた場合は手前の未実施予定を現在ゲームの起点に含めない', () => {
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-finished', status: 'finished',
              actualStartTime: '2026-06-21T09:00:00+09:00',
              completedAt: '2026-06-21T09:30:00+09:00',
              runnerResults: [{ performerId: 'p1', finishTimeSeconds: 1800 }],
            },
            { gameId: 'g-skipped', status: 'scheduled', prepTimeSeconds: 600 },
            { gameId: 'g-cancelled', status: 'cancelled' },
            { gameId: 'g-current', status: 'current', prepTimeSeconds: 600,
              scheduledStartTime: '2026-06-21T15:00:00+09:00' },
            { gameId: 'g-next', status: 'scheduled', prepTimeSeconds: 300 },
          ],
        });
        const games = ['g-skipped', 'g-current', 'g-next'].map((id) => buildGame({ id }));
        const result = schedule.recalculatePlannedStarts(
          runLookupOf([]), gameLookupOf(games), t('2026-06-21T09:30:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        expect(result.data.schedule.toSnapshot().entries[4]?.scheduledStartTime).toBe('2026-06-21T01:15:00.000Z');
        expect(result.data.warnings).toEqual([]);
      });

      it.each([
        ['予定前', '2026-06-21T09:30:00+09:00', '2026-06-21T10:35:00+09:00'],
        ['予定後', '2026-06-21T10:20:00+09:00', '2026-06-21T10:55:00+09:00'],
      ])('未開始で現在時刻が%sなら開始見込みから後続を計算する', (_label, now, expected) => {
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-current',
              status: 'current',
              scheduledStartTime: '2026-06-21T10:00:00+09:00',
              prepTimeSeconds: 600,
            },
            { gameId: 'g-next', status: 'scheduled', prepTimeSeconds: 300 },
          ],
        });
        const games = [buildGame({ id: 'g-current' }), buildGame({ id: 'g-next' })];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]), gameLookupOf(games), t(now));
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        expect(entries[0]?.scheduledStartTime).toBe('2026-06-21T10:00:00+09:00');
        expect(entries[1]?.scheduledStartTime).toBe(new Date(expected).toISOString());
        expect(result.data.warnings).toEqual([]);
      });

      it('未開始の現在ゲームに予定時刻がなければ前の完了と自身の準備時間を使う', () => {
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-finished',
              status: 'finished',
              actualStartTime: '2026-06-21T09:00:00+09:00',
              completedAt: '2026-06-21T09:30:00+09:00',
              runnerResults: [{ performerId: 'p1', finishTimeSeconds: 1800 }],
            },
            { gameId: 'g-current', status: 'current', prepTimeSeconds: 600 },
            { gameId: 'g-next', status: 'scheduled', prepTimeSeconds: 300 },
          ],
        });
        const games = [buildGame({ id: 'g-current' }), buildGame({ id: 'g-next' })];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T09:30:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        expect(entries[1]?.scheduledStartTime).toBeUndefined();
        expect(entries[2]?.scheduledStartTime).toBe('2026-06-21T01:15:00.000Z');
        expect(result.data.warnings).toEqual([]);
      });

      it('未開始の現在ゲームに準備時間がなければ警告して前の完了から計算する', () => {
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-finished',
              status: 'finished',
              actualStartTime: '2026-06-21T09:00:00+09:00',
              completedAt: '2026-06-21T09:30:00+09:00',
              runnerResults: [{ performerId: 'p1', finishTimeSeconds: 1800 }],
            },
            { gameId: 'g-current', status: 'current', scheduledStartTime: '2026-06-21T15:00:00+09:00' },
            { gameId: 'g-next', status: 'scheduled', prepTimeSeconds: 300 },
          ],
        });
        const games = [buildGame({ id: 'g-current' }), buildGame({ id: 'g-next' })];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T09:00:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        expect(result.data.schedule.toSnapshot().entries[2]?.scheduledStartTime).toBe(
          '2026-06-21T01:05:00.000Z',
        );
        expect(result.data.warnings).toEqual(['エントリ g-current の準備時間が未設定']);
      });

      it('未開始の現在ゲームの EST がなければ警告して後続への連鎖を切る', () => {
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-current',
              status: 'current',
              scheduledStartTime: '2026-06-21T10:00:00+09:00',
            },
            { gameId: 'g-next', status: 'scheduled', prepTimeSeconds: 300 },
          ],
        });
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf([buildGame({ id: 'g-next' })]),
          t('2026-06-21T09:00:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        expect(result.data.schedule.toSnapshot().entries[1]?.scheduledStartTime).toBeUndefined();
        expect(result.data.warnings).toEqual(['ゲーム g-current の EST が取得できない']);
      });

      it('アンカー+EST 完了見込みを基準に後続を再計算する(now が見込み未満ならスリップなし)', () => {
        // g-current のアンカー=10:00、EST=30分 → 完了見込み 10:30。now=10:15 はスリップ未発生。
        // g-next seed = 10:30 + g-next 自身の prepTime(5分) = 10:35。
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-current',
              status: 'current',
              prepTimeSeconds: 10 * 60,
            },
            { gameId: 'g-next', status: 'scheduled', prepTimeSeconds: 5 * 60 },
          ],
        });
        const runs = [
          buildRunningRun({
            gameId: 'g-current',
            actualStartTime: '2026-06-21T10:00:00+09:00',
            runnerIds: ['p1'],
          }),
        ];
        const games = [
          buildGame({ id: 'g-current', estimateSeconds: 30 * 60 }),
          buildGame({ id: 'g-next', estimateSeconds: 30 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf(runs),
          gameLookupOf(games),
          t('2026-06-21T10:15:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        expect(entries[1]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:35:00+09:00').toISOString(),
        );
        expect(result.data.warnings).toEqual([]);
      });

      it('now が完了見込みを超えたら slip 基準(prevCompletionAt = max(計算値, now))で後続を押す', () => {
        // g-current アンカー=10:00、EST=30分 → 完了見込み 10:30。now=10:40 は超過。
        // prevCompletionAt = max(10:30, 10:40) = 10:40。g-next seed = 10:40 + g-next prep(5分) = 10:45。
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-current',
              status: 'current',
              prepTimeSeconds: 10 * 60,
            },
            { gameId: 'g-next', status: 'scheduled', prepTimeSeconds: 5 * 60 },
          ],
        });
        const runs = [
          buildRunningRun({
            gameId: 'g-current',
            actualStartTime: '2026-06-21T10:00:00+09:00',
            runnerIds: ['p1'],
          }),
        ];
        const games = [
          buildGame({ id: 'g-current', estimateSeconds: 30 * 60 }),
          buildGame({ id: 'g-next', estimateSeconds: 30 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf(runs),
          gameLookupOf(games),
          t('2026-06-21T10:40:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        expect(entries[1]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:45:00+09:00').toISOString(),
        );
      });

      it('slip 基準の now が秒未満を持っても書き出す予定時刻は秒精度に揃える(churn 防止)', () => {
        // g-current アンカー=10:00、EST=30分 → 完了見込み 10:30。now=10:40:00.500 は超過。
        // slip 基準 prevCompletionAt = max(10:30, 10:40:00.500) = 10:40:00.500 で ms を持つが、
        // Replicant へ書き出す scheduledStartTime は秒精度(ms=000)へ切り詰める(10 秒周期の churn 防止)。
        // seed = 10:40:00.500 + g-next 自身の prep(5分) = 10:45:00.500 → 秒精度で 10:45:00.000。
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-current',
              status: 'current',
              prepTimeSeconds: 10 * 60,
            },
            { gameId: 'g-next', status: 'scheduled', prepTimeSeconds: 5 * 60 },
          ],
        });
        const runs = [
          buildRunningRun({
            gameId: 'g-current',
            actualStartTime: '2026-06-21T10:00:00+09:00',
            runnerIds: ['p1'],
          }),
        ];
        const games = [
          buildGame({ id: 'g-current', estimateSeconds: 30 * 60 }),
          buildGame({ id: 'g-next', estimateSeconds: 30 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf(runs),
          gameLookupOf(games),
          t('2026-06-21T10:40:00.500+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        // g-next seed = 10:40:00.500 + 5分 = 10:45:00.500 → 秒精度に切り詰めて 10:45:00.000。
        expect(entries[1]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:45:00+09:00').toISOString(),
        );
        // 書き出す ISO の末尾ミリ秒が常に 000(秒精度)であることを明示的に固定する。
        expect(entries[1]?.scheduledStartTime).toMatch(/\.000Z$/);
      });

      it('current のタイマーが未開始(アンカー不在)でも warnings を返さない', () => {
        const schedule = buildSchedule({
          entries: [{ gameId: 'g-current', status: 'current' }],
        });
        const games = [buildGame({ id: 'g-current' })];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T10:00:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        expect(result.data.warnings).toEqual([]);
      });
    });

    describe('scheduled エントリ', () => {
      it('prevCompletionAt + 自エントリの prepTime で次の scheduledStartTime を算出する', () => {
        // 上書きで chain を開始: o(override=10:00, EST=30分) → 完了見込み 10:30。
        // s1 seed = 10:30 + s1 自身の prepTime(5分) = 10:35。s1 EST=15分 → 完了見込み 10:50。
        // s2 seed = 10:50 + s2 自身の prepTime(5分) = 10:55。
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-override',
              status: 'scheduled',
              overrideScheduledTime: '2026-06-21T10:00:00+09:00',
              prepTimeSeconds: 10 * 60,
            },
            { gameId: 'g-s1', status: 'scheduled', prepTimeSeconds: 5 * 60 },
            { gameId: 'g-s2', status: 'scheduled', prepTimeSeconds: 5 * 60 },
          ],
        });
        const games = [
          buildGame({ id: 'g-override', estimateSeconds: 30 * 60 }),
          buildGame({ id: 'g-s1', estimateSeconds: 15 * 60 }),
          buildGame({ id: 'g-s2', estimateSeconds: 20 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T09:00:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        // override entry は元値(scheduledStartTime)を書き換えない(マーカー単存・元値不変)。
        // 元 entry には scheduledStartTime を指定していないため undefined のまま、マーカーが残る。
        expect(entries[0]?.scheduledStartTime).toBeUndefined();
        expect(entries[0]?.overrideScheduledTime).toBe('2026-06-21T10:00:00+09:00');
        // 後続 scheduled は override 値を effective seed として計算結果を書き戻す(UTC 表記)。
        expect(entries[1]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:35:00+09:00').toISOString(),
        );
        expect(entries[2]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:55:00+09:00').toISOString(),
        );
        expect(result.data.warnings).toEqual([]);
      });

      it('prevCompletionAt が無い先頭 scheduled は scheduledStartTime を変更しない', () => {
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-first',
              status: 'scheduled',
              scheduledStartTime: '2026-06-21T10:00:00+09:00',
              prepTimeSeconds: 5 * 60,
            },
          ],
        });
        const games = [buildGame({ id: 'g-first' })];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T09:00:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        expect(entries[0]?.scheduledStartTime).toBe('2026-06-21T10:00:00+09:00');
        expect(result.data.warnings).toEqual([]);
      });

      it('先頭 scheduled の scheduledStartTime を起点として後続 scheduled を計算する', () => {
        // 先頭 scheduled が自身の scheduledStartTime を持つ場合、その値を chain seed として後続を計算する。
        // 先頭 entry の元値は不変。先頭は chain 起点のため自身の prep を適用せず、後続は各自の prep を加えて書き戻す。
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-first',
              status: 'scheduled',
              scheduledStartTime: '2026-06-21T10:00:00+09:00',
              prepTimeSeconds: 10 * 60,
            },
            { gameId: 'g-second', status: 'scheduled', prepTimeSeconds: 5 * 60 },
            { gameId: 'g-third', status: 'scheduled', prepTimeSeconds: 5 * 60 },
          ],
        });
        const games = [
          buildGame({ id: 'g-first', estimateSeconds: 30 * 60 }),
          buildGame({ id: 'g-second', estimateSeconds: 15 * 60 }),
          buildGame({ id: 'g-third', estimateSeconds: 20 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T09:00:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        // 先頭の元値は不変。
        expect(entries[0]?.scheduledStartTime).toBe('2026-06-21T10:00:00+09:00');
        // 後続 = 10:00 + 30(先頭 EST) + g-second prep(5分) = 10:35
        expect(entries[1]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:35:00+09:00').toISOString(),
        );
        // 末尾 = 10:35 + 15(g-second EST) + g-third prep(5分) = 10:55
        expect(entries[2]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:55:00+09:00').toISOString(),
        );
        expect(result.data.warnings).toEqual([]);
      });

      it('先頭 scheduled が overrideScheduledTime も scheduledStartTime も持たない場合は chain を切る', () => {
        // 起点 wall-clock が存在しないため計算不能。先頭は元値(undefined)のまま、後続も計算不能で
        // 元値を維持する(警告は積まない・前 entry 不在は計算対象外で初期値保護)。
        const schedule = buildSchedule({
          entries: [
            { gameId: 'g-first', status: 'scheduled', prepTimeSeconds: 10 * 60 },
            { gameId: 'g-second', status: 'scheduled' },
          ],
        });
        const games = [
          buildGame({ id: 'g-first', estimateSeconds: 30 * 60 }),
          buildGame({ id: 'g-second', estimateSeconds: 15 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T09:00:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        expect(entries[0]?.scheduledStartTime).toBeUndefined();
        expect(entries[1]?.scheduledStartTime).toBeUndefined();
        expect(result.data.warnings).toEqual([]);
      });
    });

    describe('上書き済み(overrideScheduledTime)', () => {
      it('元値(scheduledStartTime)は不変・overrideScheduledTime マーカーで後続 seed = 上書き値 + Game.EST で押す', () => {
        // マーカー単存・元値不変。Calculator は effective = override ?? scheduledStartTime で seed を選ぶ。
        const originalIso = '2026-06-21T09:00:00+09:00';
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-override',
              status: 'scheduled',
              scheduledStartTime: originalIso,
              overrideScheduledTime: '2026-06-21T13:00:00+09:00',
              prepTimeSeconds: 10 * 60,
            },
            { gameId: 'g-next', status: 'scheduled', prepTimeSeconds: 5 * 60 },
          ],
        });
        const games = [
          buildGame({ id: 'g-override', estimateSeconds: 20 * 60 }),
          buildGame({ id: 'g-next', estimateSeconds: 30 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T09:00:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        // 元値 scheduledStartTime は recalculate で書き換えられない。
        expect(entries[0]?.scheduledStartTime).toBe(originalIso);
        // override 値 13:00 + EST(20分) + g-next 自身の prepTime(5分) = 13:25
        expect(entries[1]?.scheduledStartTime).toBe(
          new Date('2026-06-21T13:25:00+09:00').toISOString(),
        );
        expect(entries[0]?.overrideScheduledTime).toBe('2026-06-21T13:00:00+09:00');
      });

      it('上書き値の Game.EST が欠落していても元値(scheduledStartTime)は不変で warnings を積む', () => {
        const originalIso = '2026-06-21T09:00:00+09:00';
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-override',
              status: 'scheduled',
              scheduledStartTime: originalIso,
              overrideScheduledTime: '2026-06-21T13:00:00+09:00',
              prepTimeSeconds: 10 * 60,
            },
            { gameId: 'g-next', status: 'scheduled', prepTimeSeconds: 5 * 60 },
          ],
        });
        // g-override の Game を提供しない → EST 取得失敗
        const games = [buildGame({ id: 'g-next' })];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T09:00:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        // 元値・マーカー共に保持され、警告だけ追加される。
        expect(entries[0]?.scheduledStartTime).toBe(originalIso);
        expect(entries[0]?.overrideScheduledTime).toBe('2026-06-21T13:00:00+09:00');
        expect(result.data.warnings.some((w) => w.includes('g-override'))).toBe(true);
      });
    });

    describe('上書きと実績の優先(override は scheduled のみ effective)', () => {
      it('current では override を無視しアンカー+EST を seed にする(スリップなし)', () => {
        // 上書き 13:00 は予定フェーズの指示。走行開始後はアンカー=10:00 が現実の基準。
        // 完了見込み 10:30(now=10:15 でスリップなし)→ g-next seed = 10:30 + g-next prep(5分) = 10:35。
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-current',
              status: 'current',
              overrideScheduledTime: '2026-06-21T13:00:00+09:00',
              prepTimeSeconds: 10 * 60,
            },
            { gameId: 'g-next', status: 'scheduled', prepTimeSeconds: 5 * 60 },
          ],
        });
        const runs = [
          buildRunningRun({
            gameId: 'g-current',
            actualStartTime: '2026-06-21T10:00:00+09:00',
            runnerIds: ['p1'],
          }),
        ];
        const games = [
          buildGame({ id: 'g-current', estimateSeconds: 30 * 60 }),
          buildGame({ id: 'g-next', estimateSeconds: 30 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf(runs),
          gameLookupOf(games),
          t('2026-06-21T10:15:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        expect(entries[1]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:35:00+09:00').toISOString(),
        );
        // マーカー自体は不変(clear 経路なし)。scheduled に戻れば再び effective になる。
        expect(entries[0]?.overrideScheduledTime).toBe('2026-06-21T13:00:00+09:00');
        expect(result.data.warnings).toEqual([]);
      });

      it('current では override を無視し now 超過分のスリップを後続に反映する', () => {
        // アンカー=10:00・EST=30分 → 完了見込み 10:30。now=10:40 で超過。
        // seed = max(10:30, 10:40) = 10:40 → g-next = 10:40 + g-next prep(5分) = 10:45。
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-current',
              status: 'current',
              overrideScheduledTime: '2026-06-21T13:00:00+09:00',
              prepTimeSeconds: 10 * 60,
            },
            { gameId: 'g-next', status: 'scheduled', prepTimeSeconds: 5 * 60 },
          ],
        });
        const runs = [
          buildRunningRun({
            gameId: 'g-current',
            actualStartTime: '2026-06-21T10:00:00+09:00',
            runnerIds: ['p1'],
          }),
        ];
        const games = [
          buildGame({ id: 'g-current', estimateSeconds: 30 * 60 }),
          buildGame({ id: 'g-next', estimateSeconds: 30 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf(runs),
          gameLookupOf(games),
          t('2026-06-21T10:40:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        expect(entries[1]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:45:00+09:00').toISOString(),
        );
        expect(result.data.warnings).toEqual([]);
      });

      it('finished では override を無視し吸収済み完了実績を seed にする', () => {
        // 完了実績: 吸収済み completedAt=10:30(壁時計の完了瞬間)。
        // g-next seed = 10:30 + g-next prep(5分) = 10:35(上書き 13:00 は使わない)。
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-finished',
              status: 'finished',
              overrideScheduledTime: '2026-06-21T13:00:00+09:00',
              actualStartTime: '2026-06-21T10:00:00+09:00',
              completedAt: '2026-06-21T10:30:00+09:00',
              prepTimeSeconds: 10 * 60,
              runnerResults: [{ performerId: 'p1', finishTimeSeconds: 30 * 60 }],
            },
            { gameId: 'g-next', status: 'scheduled', prepTimeSeconds: 5 * 60 },
          ],
        });
        const games = [
          buildGame({ id: 'g-finished', estimateSeconds: 25 * 60 }),
          buildGame({ id: 'g-next', estimateSeconds: 30 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T10:35:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        expect(entries[1]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:35:00+09:00').toISOString(),
        );
        expect(entries[0]?.overrideScheduledTime).toBe('2026-06-21T13:00:00+09:00');
        expect(result.data.warnings).toEqual([]);
      });

      it('closing では override を無視し吸収済み完了実績を seed にする', () => {
        // 完了実績: 吸収済み completedAt=10:25(壁時計の完了瞬間)。
        // g-next seed = 10:25 + g-next prep(5分) = 10:30(上書き 13:00 は使わない)。
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-closing',
              status: 'closing',
              overrideScheduledTime: '2026-06-21T13:00:00+09:00',
              actualStartTime: '2026-06-21T10:00:00+09:00',
              completedAt: '2026-06-21T10:25:00+09:00',
              prepTimeSeconds: 10 * 60,
              finalElapsedSeconds: 25 * 60,
              runnerResults: [{ performerId: 'p1', finishTimeSeconds: 25 * 60 }],
            },
            { gameId: 'g-next', status: 'scheduled', prepTimeSeconds: 5 * 60 },
          ],
        });
        const games = [
          buildGame({ id: 'g-closing', estimateSeconds: 20 * 60 }),
          buildGame({ id: 'g-next', estimateSeconds: 30 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T10:30:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        expect(entries[1]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:30:00+09:00').toISOString(),
        );
        expect(result.data.warnings).toEqual([]);
      });

      it('cancelled では override があっても計算対象外のまま後続に影響しない', () => {
        // cancelled は上書きより先に判定され継承のみ。後続 g-after は前 entry 不在扱いで
        // 自身の scheduledStartTime を保持する(上書き 13:00 由来の chain は発生しない)。
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-cancelled',
              status: 'cancelled',
              scheduledStartTime: '2026-06-21T10:00:00+09:00',
              overrideScheduledTime: '2026-06-21T13:00:00+09:00',
              prepTimeSeconds: 10 * 60,
            },
            {
              gameId: 'g-after',
              status: 'scheduled',
              scheduledStartTime: '2026-06-21T11:00:00+09:00',
              prepTimeSeconds: 5 * 60,
            },
          ],
        });
        const games = [
          buildGame({ id: 'g-cancelled', estimateSeconds: 30 * 60 }),
          buildGame({ id: 'g-after', estimateSeconds: 30 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T09:00:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        expect(entries[0]?.scheduledStartTime).toBe('2026-06-21T10:00:00+09:00');
        expect(entries[0]?.overrideScheduledTime).toBe('2026-06-21T13:00:00+09:00');
        expect(entries[1]?.scheduledStartTime).toBe('2026-06-21T11:00:00+09:00');
        expect(result.data.warnings).toEqual([]);
      });
    });

    describe('EST 欠落(計算対象外)', () => {
      it('scheduled の Game.EST 欠落で warnings を積み、entry の scheduledStartTime はそのまま', () => {
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-anchor',
              status: 'scheduled',
              overrideScheduledTime: '2026-06-21T10:00:00+09:00',
              prepTimeSeconds: 10 * 60,
            },
            {
              gameId: 'g-no-est',
              status: 'scheduled',
              scheduledStartTime: '2026-06-21T09:00:00+09:00',
              prepTimeSeconds: 5 * 60,
            },
          ],
        });
        const games = [buildGame({ id: 'g-anchor', estimateSeconds: 30 * 60 })];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T08:00:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        // g-no-est はそのまま(変更されない)
        expect(entries[1]?.scheduledStartTime).toBe('2026-06-21T09:00:00+09:00');
        expect(result.data.warnings.some((w) => w.includes('g-no-est'))).toBe(true);
        expect(result.data.warnings.some((w) => w.includes('EST'))).toBe(true);
      });
    });

    describe('手動上書き準備時間(overridePrepTime)', () => {
      it('overridePrepTimeSeconds が設定されていれば prepTimeSeconds を上書きして seed 計算に使う', () => {
        // g-override(override=10:00, EST=30分) → 完了見込み 10:30。
        // g-next は prepTimeSeconds=10分だが overridePrepTimeSeconds=20分が優先(帰属先は当該 entry)。
        // g-next seed = 10:30 + 20分(override prepTime 優先) = 10:50。
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-override',
              status: 'scheduled',
              overrideScheduledTime: '2026-06-21T10:00:00+09:00',
              prepTimeSeconds: 10 * 60,
            },
            {
              gameId: 'g-next',
              status: 'scheduled',
              prepTimeSeconds: 10 * 60,
              overridePrepTimeSeconds: 20 * 60,
            },
          ],
        });
        const games = [
          buildGame({ id: 'g-override', estimateSeconds: 30 * 60 }),
          buildGame({ id: 'g-next', estimateSeconds: 30 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T09:00:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        expect(entries[1]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:50:00+09:00').toISOString(),
        );
      });
    });

    describe('準備時間欠落', () => {
      it('対象エントリの prepTime 未設定で warnings を積み、seed は prevCompletionAt をそのまま使う', () => {
        // g-override(override=10:00, EST=30分) → 完了見込み 10:30。
        // g-next 自身の prepTimeSeconds 未設定 → seed = 10:30 のまま(prepTime=0 扱いではなく警告)。
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-override',
              status: 'scheduled',
              overrideScheduledTime: '2026-06-21T10:00:00+09:00',
              prepTimeSeconds: 10 * 60,
            },
            { gameId: 'g-next', status: 'scheduled' },
          ],
        });
        const games = [
          buildGame({ id: 'g-override', estimateSeconds: 30 * 60 }),
          buildGame({ id: 'g-next', estimateSeconds: 30 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T08:00:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        // 上書き 10:00 + EST 30分 = 10:30。g-next の prepTime 欠落のため 10:30 をそのまま seed。
        expect(entries[1]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:30:00+09:00').toISOString(),
        );
        expect(result.data.warnings.some((w) => w.includes('g-next'))).toBe(true);
        expect(result.data.warnings.some((w) => w.includes('準備時間'))).toBe(true);
      });
    });

    describe('準備時間の帰属(そのゲームの前に帰属)', () => {
      it('各 scheduled の開始予定は直前 entry ではなくその entry 自身の prep で算出する', () => {
        // finished 完了 10:00 を起点。g-a(prep=3分, EST=10分)・g-b(prep=7分, EST=10分)。
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-finished',
              status: 'finished',
              actualStartTime: '2026-06-21T09:30:00+09:00',
              completedAt: '2026-06-21T10:00:00+09:00',
              prepTimeSeconds: 1 * 60,
              runnerResults: [{ performerId: 'p1', finishTimeSeconds: 30 * 60 }],
            },
            { gameId: 'g-a', status: 'scheduled', prepTimeSeconds: 3 * 60 },
            { gameId: 'g-b', status: 'scheduled', prepTimeSeconds: 7 * 60 },
          ],
        });
        const games = [
          buildGame({ id: 'g-finished', estimateSeconds: 30 * 60 }),
          buildGame({ id: 'g-a', estimateSeconds: 10 * 60 }),
          buildGame({ id: 'g-b', estimateSeconds: 10 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T10:00:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        expect(entries[1]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:03:00+09:00').toISOString(),
        );
        expect(entries[2]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:20:00+09:00').toISOString(),
        );
        expect(result.data.warnings).toEqual([]);
      });

      it('準備時間が同値の各エントリについて開始予定列を計算する', () => {
        // finished 完了 10:00 → g-a = 10:00 + 5分 = 10:05、完了 10:15 → g-b = 10:15 + 5分 = 10:20。
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-finished',
              status: 'finished',
              actualStartTime: '2026-06-21T09:30:00+09:00',
              completedAt: '2026-06-21T10:00:00+09:00',
              prepTimeSeconds: 5 * 60,
              runnerResults: [{ performerId: 'p1', finishTimeSeconds: 30 * 60 }],
            },
            { gameId: 'g-a', status: 'scheduled', prepTimeSeconds: 5 * 60 },
            { gameId: 'g-b', status: 'scheduled', prepTimeSeconds: 5 * 60 },
          ],
        });
        const games = [
          buildGame({ id: 'g-finished', estimateSeconds: 30 * 60 }),
          buildGame({ id: 'g-a', estimateSeconds: 10 * 60 }),
          buildGame({ id: 'g-b', estimateSeconds: 10 * 60 }),
        ];
        const result = schedule.recalculatePlannedStarts(runLookupOf([]),
          gameLookupOf(games),
          t('2026-06-21T10:00:00+09:00'),
        );
        expect(isOk(result)).toBe(true);
        if (!isOk(result)) return;
        const entries = result.data.schedule.toSnapshot().entries;
        expect(entries[1]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:05:00+09:00').toISOString(),
        );
        expect(entries[2]?.scheduledStartTime).toBe(
          new Date('2026-06-21T10:20:00+09:00').toISOString(),
        );
        expect(result.data.warnings).toEqual([]);
      });
    });

    describe('純関数性', () => {
      it('同じ入力に対して同じ結果(scheduledStartTime と warnings)を返す', () => {
        const schedule = buildSchedule({
          entries: [
            {
              gameId: 'g-override',
              status: 'scheduled',
              overrideScheduledTime: '2026-06-21T10:00:00+09:00',
              prepTimeSeconds: 10 * 60,
            },
            { gameId: 'g-next', status: 'scheduled', prepTimeSeconds: 5 * 60 },
          ],
        });
        const games = [
          buildGame({ id: 'g-override', estimateSeconds: 30 * 60 }),
          buildGame({ id: 'g-next', estimateSeconds: 30 * 60 }),
        ];
        const lookupGames = gameLookupOf(games);
        const lookupRuns = runLookupOf([]);
        const now = t('2026-06-21T09:00:00+09:00');

        const first = schedule.recalculatePlannedStarts(lookupRuns, lookupGames, now);
        const second = schedule.recalculatePlannedStarts(lookupRuns, lookupGames, now);
        expect(isOk(first)).toBe(true);
        expect(isOk(second)).toBe(true);
        if (!isOk(first) || !isOk(second)) return;
        expect(first.data.schedule.toSnapshot()).toEqual(
          second.data.schedule.toSnapshot(),
        );
        expect(first.data.warnings).toEqual(second.data.warnings);
      });
    });
  });
});
