import { describe, expect, it } from 'vitest';

import type { PerformerId } from '@/domain/performer/performer-id';
import { createPerformerId } from '@/domain/performer/performer-id';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { CreateProgressEntryParams } from '@/domain/progress/progress-entry';
import { CompletionResult } from '@/domain/run/completion-result';
import { getUserMessage } from '@/domain/shared/app-error';
import { isErr, isOk } from '@/domain/shared/result';
import type { Duration } from '@/domain/time/duration';
import { createDuration } from '@/domain/time/duration';
import type { WallClockTime } from '@/domain/time/wall-clock-time';
import { createWallClockTime } from '@/domain/time/wall-clock-time';

// テスト前提崩れは即停止して原因を局所化する(集約跨ぎ VO の構築用ヘルパ)。
const wallClock = (iso: string): WallClockTime => {
  const r = createWallClockTime(iso);
  if (!isOk(r)) throw new Error('テスト前提崩れ: WallClockTime 生成失敗');
  return r.data;
};
const duration = (n: number): Duration => {
  const r = createDuration(n);
  if (!isOk(r)) throw new Error('テスト前提崩れ: Duration 生成失敗');
  return r.data;
};
const performerId = (raw: string): PerformerId => {
  const r = createPerformerId(raw);
  if (!isOk(r)) throw new Error('テスト前提崩れ: PerformerId 生成失敗');
  return r.data;
};

// 解釈可能な ISO 8601(タイムゾーン付き)の実開始アンカー。
const anchor = '2026-06-21T10:00:00+09:00';
// 壁時計の完了瞬間(アンカーより後)。
const completedIso = '2026-06-21T10:30:00+09:00';

// 計測中ガードの CONFLICT が operator へ案内する対処文言(dashboard の ack 表示にそのまま出る)。
const MEASURING_GUARD_HINT =
  '走者が計測中のため進行を変更できません。該当走者の完走またはリタイアを確定するか、タイマーをリセットしてから操作してください。';

// 進行エントリ(完了吸収なし)の最小パラメータ。
const entry = (gameId: string, status: string): CreateProgressEntryParams => ({
  gameId,
  status,
});

// 完了(finished)エントリの最小パラメータ(アンカー必須)。
const finishedEntry = (gameId: string): CreateProgressEntryParams => ({
  gameId,
  status: 'finished',
  actualStartTime: anchor,
  finalElapsedSeconds: 25 * 60,
});

// テスト前提の LiveSchedule を生成する。
const createSchedule = (
  entries: readonly CreateProgressEntryParams[],
): LiveSchedule => {
  const result = LiveSchedule.create({ entries });
  if (!isOk(result)) throw new Error('テスト前提の生成に失敗');
  return result.data;
};

// toSnapshot から (gameId, status) の対応列を取り出す(順序保持・状態遷移の確認に用いる)。
const statuses = (
  schedule: LiveSchedule,
): readonly (readonly [string, string])[] =>
  schedule
    .toSnapshot()
    .entries.map((e): readonly [string, string] => [e.gameId, e.status]);

// 現在(status=current)のエントリ数(不変条件「現在は高々1」の確認に用いる)。
const currentCount = (schedule: LiveSchedule): number =>
  schedule.toSnapshot().entries.filter((e) => e.status === 'current').length;

describe('LiveSchedule', () => {
  describe('replaceCompletion', () => {
    it.each(['closing', 'finished'] as const)('%s の結果を置き換えて他の属性を維持する', (status) => {
      const schedule = createSchedule([{
        ...finishedEntry('g1'),
        status,
        completedAt: completedIso,
        runnerResults: [{ performerId: 'p-1', finishTimeSeconds: 100 }],
      }]);
      const completion = CompletionResult.withAnchor({
        actualStartTime: wallClock(anchor),
        completedAt: wallClock(completedIso),
        finalElapsed: duration(90),
        runnerResults: [{ performerId: performerId('p-1'), finishTime: duration(90) }],
      });
      const result = schedule.replaceCompletion('g1', completion);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toSnapshot().entries[0]).toMatchObject({
        status,
        completedAt: completedIso,
        finalElapsedSeconds: 90,
        runnerResults: [{ performerId: 'p-1', finishTimeSeconds: 90 }],
      });
    });

    it('current と存在しないエントリは更新できない', () => {
      const schedule = createSchedule([entry('g1', 'current')]);
      const completion = CompletionResult.withAnchor({
        actualStartTime: wallClock(anchor),
        completedAt: wallClock(completedIso),
      });
      expect(isErr(schedule.replaceCompletion('g1', completion))).toBe(true);
      expect(isErr(schedule.replaceCompletion('missing', completion))).toBe(true);
    });
  });

  describe('rewind', () => {
    it('完了と現在の結果を消し、スキップと予定の設定と順序を維持して先頭から再開する', () => {
      const schedule = createSchedule([
        { ...finishedEntry('g1'), completedAt: completedIso, runnerResults: [{ performerId: 'p-1', finishTimeSeconds: 120 }], isBackup: true, prepTimeSeconds: 30, overridePrepTimeSeconds: 40, scheduledStartTime: anchor, overrideScheduledTime: anchor },
        entry('skip', 'cancelled'),
        entry('g2', 'current'),
        entry('g3', 'scheduled'),
      ]);
      const result = schedule.rewind();
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([['g1', 'current'], ['skip', 'cancelled'], ['g2', 'scheduled'], ['g3', 'scheduled']]);
      expect(result.data.toSnapshot().entries[0]).toMatchObject({ isBackup: true, prepTimeSeconds: 30, overridePrepTimeSeconds: 40, scheduledStartTime: anchor, overrideScheduledTime: anchor });
      expect(result.data.toSnapshot().entries[0]).not.toHaveProperty('actualStartTime');
      expect(result.data.toSnapshot().entries[0]).not.toHaveProperty('completedAt');
      expect(result.data.toSnapshot().entries[0]).not.toHaveProperty('finalElapsedSeconds');
      expect(result.data.toSnapshot().entries[0]).not.toHaveProperty('runnerResults');
      expect(result.data.toSnapshot().entries[2]).not.toHaveProperty('actualStartTime');
    });

    it.each(['finished', 'closing'] as const)('先頭以外の %s の結果もすべて消して予定に戻す', (status) => {
      const schedule = createSchedule([
        entry('g1', 'scheduled'),
        {
          ...finishedEntry('g2'),
          status,
          completedAt: completedIso,
          runnerResults: [{ performerId: 'p-1', finishTimeSeconds: 120 }],
        },
      ]);
      const result = schedule.rewind();
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([['g1', 'current'], ['g2', 'scheduled']]);
      const rewoundEntry = result.data.toSnapshot().entries[1];
      expect(rewoundEntry).not.toHaveProperty('actualStartTime');
      expect(rewoundEntry).not.toHaveProperty('completedAt');
      expect(rewoundEntry).not.toHaveProperty('finalElapsedSeconds');
      expect(rewoundEntry).not.toHaveProperty('runnerResults');
    });

    it.each([[[]], [[entry('skip', 'cancelled')]]])('再開可能なゲームがなければエラーを返す', (entries) => {
      expect(isErr(createSchedule(entries).rewind())).toBe(true);
    });
  });

  describe('create', () => {
    it('複数の進行エントリから順序保持で生成し toSnapshot で取り出せる', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
        entry('g3', 'scheduled'),
      ]);
      expect(statuses(schedule)).toEqual([
        ['g1', 'current'],
        ['g2', 'scheduled'],
        ['g3', 'scheduled'],
      ]);
    });

    it('空の進行エントリ列でも生成できる(現在不在=待機)', () => {
      const result = LiveSchedule.create({ entries: [] });
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toSnapshot().entries).toEqual([]);
    });

    it('現在(current)が2件以上は不変条件違反で VALIDATION エラーを返す', () => {
      const result = LiveSchedule.create({
        entries: [entry('g1', 'current'), entry('g2', 'current')],
      });
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('GameId が重複すると VALIDATION エラーを返す', () => {
      const result = LiveSchedule.create({
        entries: [entry('g1', 'scheduled'), entry('g1', 'scheduled')],
      });
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('エントリの VO 違反(空 gameId)は VALIDATION エラーを返す', () => {
      const result = LiveSchedule.create({ entries: [entry('', 'scheduled')] });
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });

  describe('reconstruct(DTO 往復)', () => {
    it('toSnapshot ⇔ reconstruct で同値に復元できる', () => {
      const schedule = createSchedule([
        finishedEntry('g0'),
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
        entry('g3', 'cancelled'),
      ]);
      const snapshot = schedule.toSnapshot();
      const restored = LiveSchedule.reconstruct(snapshot);
      expect(isOk(restored)).toBe(true);
      if (!isOk(restored)) return;
      expect(restored.data.toSnapshot()).toEqual(snapshot);
    });

    it('不変条件違反の DTO(current 2件)は復元できない', () => {
      const corrupt: LiveScheduleDTO = {
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'current' },
        ],
      };
      const restored = LiveSchedule.reconstruct(corrupt);
      expect(isErr(restored)).toBe(true);
      if (isErr(restored)) expect(restored.error.code).toBe('VALIDATION');
    });

    // ── 不変条件 [scheduled 残存 ⇒ active(current/closing) 1 件] (永続化境界 fail-fast) ──────
    // create は許容する初期/中間状態(active 0)も、scheduled が残るなら reconstruct(at-rest)で INVARIANT
    // 違反として弾く。復旧は呼出側(application 層)が ensureCurrent() で先頭 scheduled を昇格する責務。
    // scheduled 皆無(全終端)は昇格先が無いイベント終了状態として許容する(後続テスト)。

    it('entries 空の DTO は復元できる(待機相当・不変条件は entries > 0 のみに発火)', () => {
      const restored = LiveSchedule.reconstruct({ entries: [] });
      expect(isOk(restored)).toBe(true);
      if (!isOk(restored)) return;
      expect(restored.data.toSnapshot().entries).toEqual([]);
    });

    it('entries 存在(scheduled のみ)で current 0 件の DTO は INVARIANT エラー', () => {
      // 「未開始(初回 import 直後)で current が立っていない」状態を at-rest で持たないことを担保する。
      const corrupt: LiveScheduleDTO = {
        entries: [
          { gameId: 'g1', status: 'scheduled' },
          { gameId: 'g2', status: 'scheduled' },
        ],
      };
      const restored = LiveSchedule.reconstruct(corrupt);
      expect(isErr(restored)).toBe(true);
      if (isErr(restored)) expect(restored.error.code).toBe('INVARIANT');
    });

    it('entries 存在(finished + scheduled)で current 0 件の DTO は INVARIANT エラー', () => {
      // 「前枠完了直後で次枠を current にしていない」状態を at-rest で持たないことを担保する。
      const corrupt: LiveScheduleDTO = {
        entries: [
          {
            gameId: 'g1',
            status: 'finished',
            actualStartTime: anchor,
            finalElapsedSeconds: 25 * 60,
          },
          { gameId: 'g2', status: 'scheduled' },
        ],
      };
      const restored = LiveSchedule.reconstruct(corrupt);
      expect(isErr(restored)).toBe(true);
      if (isErr(restored)) expect(restored.error.code).toBe('INVARIANT');
    });

    it('entries 存在(全 finished・scheduled 皆無)は復元できる(イベント終了状態・昇格先が無く回復不要)', () => {
      // 全 entry が終端(finished)に達し scheduled が残らない状態はイベント終了として at-rest で許容する
      // (ensureCurrent の昇格先が無く「呼び忘れ」でもないため fail-fast の対象外)。
      const terminal: LiveScheduleDTO = {
        entries: [
          {
            gameId: 'g1',
            status: 'finished',
            actualStartTime: anchor,
          },
        ],
      };
      const restored = LiveSchedule.reconstruct(terminal);
      expect(isOk(restored)).toBe(true);
      if (!isOk(restored)) return;
      expect(restored.data.toSnapshot().entries.map((e) => e.status)).toEqual([
        'finished',
      ]);
    });

    it('entries 存在(finished + cancelled 混在・scheduled 皆無)は復元できる(イベント終了状態)', () => {
      // 完了と中止が混在し scheduled が残らない終端も許容する(skip で最終 current を中止した終端を再現)。
      const terminal: LiveScheduleDTO = {
        entries: [
          {
            gameId: 'g1',
            status: 'finished',
            actualStartTime: anchor,
            finalElapsedSeconds: 20 * 60,
          },
          { gameId: 'g2', status: 'cancelled' },
        ],
      };
      const restored = LiveSchedule.reconstruct(terminal);
      expect(isOk(restored)).toBe(true);
      if (!isOk(restored)) return;
      expect(restored.data.toSnapshot().entries.map((e) => e.status)).toEqual([
        'finished',
        'cancelled',
      ]);
    });

    it('entries 存在(全 cancelled・scheduled 皆無)は復元できる(全中止の終端状態)', () => {
      const terminal: LiveScheduleDTO = {
        entries: [
          { gameId: 'g1', status: 'cancelled' },
          { gameId: 'g2', status: 'cancelled' },
        ],
      };
      const restored = LiveSchedule.reconstruct(terminal);
      expect(isOk(restored)).toBe(true);
    });

    // ── 不変条件 active = current OR closing (枠継続中の current 不在を許容する) ─────────
    // closing 状態は「走者完走後の枠継続(advance 待ち)」を表す at-rest 妥当状態であり、
    // current が無くても active=closing が立っていれば INVARIANT を満たす。

    it('entries 存在(closing 1件 + scheduled 複数)で current 0 件の DTO は復元できる(closing が active を担う)', () => {
      // 走者完走→自動 stop で current→closing になった直後の at-rest を再現する。
      // current は 0 件だが closing が active 1 件として不変条件を満たす。
      const dto: LiveScheduleDTO = {
        entries: [
          {
            gameId: 'g1',
            status: 'closing',
            actualStartTime: anchor,
            finalElapsedSeconds: 25 * 60,
          },
          { gameId: 'g2', status: 'scheduled' },
          { gameId: 'g3', status: 'scheduled' },
        ],
      };
      const restored = LiveSchedule.reconstruct(dto);
      expect(isOk(restored)).toBe(true);
      if (!isOk(restored)) return;
      expect(restored.data.toSnapshot().entries.map((e) => e.status)).toEqual([
        'closing',
        'scheduled',
        'scheduled',
      ]);
    });

    it('entries 存在(finished + closing + scheduled)で current 0 件の DTO は復元できる', () => {
      // 完了済みが手前にある列も closing 中の at-rest として扱う。
      const dto: LiveScheduleDTO = {
        entries: [
          {
            gameId: 'g0',
            status: 'finished',
            actualStartTime: anchor,
            finalElapsedSeconds: 20 * 60,
          },
          {
            gameId: 'g1',
            status: 'closing',
            actualStartTime: anchor,
            finalElapsedSeconds: 25 * 60,
          },
          { gameId: 'g2', status: 'scheduled' },
        ],
      };
      const restored = LiveSchedule.reconstruct(dto);
      expect(isOk(restored)).toBe(true);
    });

    it('entries 存在(cancelled + scheduled 複数 + closing)で current 0 件の DTO は復元できる', () => {
      // closing が active 1 件を担うため current 0 件でも不変条件を満たす。
      const dto: LiveScheduleDTO = {
        entries: [
          { gameId: 'g0', status: 'cancelled' },
          { gameId: 'g1', status: 'scheduled' },
          { gameId: 'g2', status: 'scheduled' },
          { gameId: 'g3', status: 'scheduled' },
          { gameId: 'g4', status: 'scheduled' },
          {
            gameId: 'g5',
            status: 'closing',
            actualStartTime: anchor,
            finalElapsedSeconds: 30 * 60,
          },
        ],
      };
      const restored = LiveSchedule.reconstruct(dto);
      expect(isOk(restored)).toBe(true);
    });

    // ── 不変条件 active(current+closing) === 1 件ピッタリ(配信枠の単一占有制約)─────────
    // active >= 2 は graphics SSOT「同時 1 game」と整合せず、復元時点で fail-fast する。
    // 典型的に「旧進行の closing→finished 連動を取りこぼした過渡状態」を構造的に発生不能化する。

    it('closing が 2 件並存する DTO は INVARIANT エラー(配信枠の単一占有違反)', () => {
      const corrupt: LiveScheduleDTO = {
        entries: [
          {
            gameId: 'g1',
            status: 'closing',
            actualStartTime: anchor,
            finalElapsedSeconds: 25 * 60,
          },
          {
            gameId: 'g2',
            status: 'closing',
            actualStartTime: anchor,
            finalElapsedSeconds: 18 * 60,
          },
        ],
      };
      const restored = LiveSchedule.reconstruct(corrupt);
      expect(isErr(restored)).toBe(true);
      if (isErr(restored)) expect(restored.error.code).toBe('INVARIANT');
    });

    it('closing 2 件 + 後続 current の 3 件 active 並存も INVARIANT エラー', () => {
      const corrupt: LiveScheduleDTO = {
        entries: [
          {
            gameId: 'g1',
            status: 'closing',
            actualStartTime: anchor,
            finalElapsedSeconds: 25 * 60,
          },
          {
            gameId: 'g2',
            status: 'closing',
            actualStartTime: anchor,
            finalElapsedSeconds: 18 * 60,
          },
          { gameId: 'g3', status: 'current' },
        ],
      };
      const restored = LiveSchedule.reconstruct(corrupt);
      expect(isErr(restored)).toBe(true);
      if (isErr(restored)) expect(restored.error.code).toBe('INVARIANT');
    });

    it('current 重複(2件以上)は closing の有無に関わらず VALIDATION エラー(排他制御維持)', () => {
      const corrupt: LiveScheduleDTO = {
        entries: [
          { gameId: 'g1', status: 'current' },
          { gameId: 'g2', status: 'current' },
          {
            gameId: 'g3',
            status: 'closing',
            actualStartTime: anchor,
          },
        ],
      };
      const restored = LiveSchedule.reconstruct(corrupt);
      expect(isErr(restored)).toBe(true);
      if (isErr(restored)) expect(restored.error.code).toBe('VALIDATION');
    });
  });

  describe('advanceToNext', () => {
    it('待機(現在不在)から最初の予定が現在になる', () => {
      const schedule = createSchedule([
        entry('g1', 'scheduled'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.advanceToNext(false);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g1', 'current'],
        ['g2', 'scheduled'],
      ]);
    });

    it('現在ありかつ計測中(measuring=true)は CONFLICT で拒否する', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.advanceToNext(true);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('CONFLICT');
    });

    it('計測中ガードの CONFLICT は完走/リタイア確定かリセットの対処を userHint で案内する', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.advanceToNext(true);
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.userHint).toBe(MEASURING_GUARD_HINT);
      expect(getUserMessage(result.error)).toBe(MEASURING_GUARD_HINT);
    });

    it('未計測なら旧現在は予定へ戻り、次の予定先頭が現在になる(順序保持)', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
        entry('g3', 'scheduled'),
      ]);
      const result = schedule.advanceToNext(false);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g1', 'scheduled'],
        ['g2', 'current'],
        ['g3', 'scheduled'],
      ]);
    });

    it('完了済みエントリは維持され、次の予定先頭が現在に昇格する', () => {
      const schedule = createSchedule([
        finishedEntry('g0'),
        entry('g1', 'scheduled'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.advanceToNext(false);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g0', 'finished'],
        ['g1', 'current'],
        ['g2', 'scheduled'],
      ]);
    });

    it('次の予定が無ければ現在を維持する', () => {
      const schedule = createSchedule([
        finishedEntry('g0'),
        entry('g1', 'current'),
      ]);
      const result = schedule.advanceToNext(false);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g0', 'finished'],
        ['g1', 'current'],
      ]);
      expect(currentCount(result.data)).toBe(1);
      expect(isOk(LiveSchedule.reconstruct(result.data.toSnapshot()))).toBe(true);
    });

    it('元インスタンスは不変である', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.advanceToNext(false);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data).not.toBe(schedule);
      expect(statuses(schedule)).toEqual([
        ['g1', 'current'],
        ['g2', 'scheduled'],
      ]);
    });
  });

  describe('moveTo', () => {
    it('対象 gameId が存在しなければ NOT_FOUND エラーを返す', () => {
      const schedule = createSchedule([entry('g1', 'current')]);
      const result = schedule.moveTo('zzz', false);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
    });

    it('gameId が空文字は VALIDATION エラーを返す', () => {
      const schedule = createSchedule([entry('g1', 'current')]);
      const result = schedule.moveTo('', false);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('指定(予定)を現在にし、旧現在は予定へ戻す', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
        entry('g3', 'scheduled'),
      ]);
      const result = schedule.moveTo('g3', false);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g1', 'scheduled'],
        ['g2', 'scheduled'],
        ['g3', 'current'],
      ]);
    });

    it('旧現在が計測中(measuring=true)は CONFLICT で拒否する', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.moveTo('g2', true);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('CONFLICT');
    });

    it('計測中ガードの CONFLICT は完走/リタイア確定かリセットの対処を userHint で案内する', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.moveTo('g2', true);
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.userHint).toBe(MEASURING_GUARD_HINT);
      expect(getUserMessage(result.error)).toBe(MEASURING_GUARD_HINT);
    });

    it('既に現在の対象は計測中でも冪等に成功し無変化', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.moveTo('g1', true);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g1', 'current'],
        ['g2', 'scheduled'],
      ]);
    });

    it('完了エントリへ移動でき(finished->current)、旧現在は予定へ戻る', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        finishedEntry('g2'),
      ]);
      const result = schedule.moveTo('g2', false);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g1', 'scheduled'],
        ['g2', 'current'],
      ]);
    });

    it('枠継続(closing)へは移動できず CONFLICT で拒否する(完了吸収値を破棄しない)', () => {
      // moveTo で closing を current に昇格すると transitionTo が完了吸収値
      // (actualStartTime/completedAt/finalElapsedSeconds/runnerResults)を破棄するため拒否する。
      // 昇格は advanceFromClosing、取消は revertFromClosing が正経路(revertFromClosing のガードと対称)。
      const schedule = createSchedule([
        {
          gameId: 'g1',
          status: 'closing',
          actualStartTime: anchor,
          finalElapsedSeconds: 25 * 60,
        },
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.moveTo('g1', false);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('CONFLICT');
    });

    it('中止(cancelled)エントリへの移動は不許可遷移で VALIDATION エラーを返す', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'cancelled'),
      ]);
      const result = schedule.moveTo('g2', false);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('現在不在(待機)から指定を現在にできる', () => {
      const schedule = createSchedule([
        entry('g1', 'scheduled'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.moveTo('g2', false);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g1', 'scheduled'],
        ['g2', 'current'],
      ]);
    });

    it('元インスタンスは不変である', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.moveTo('g2', false);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data).not.toBe(schedule);
      expect(statuses(schedule)).toEqual([
        ['g1', 'current'],
        ['g2', 'scheduled'],
      ]);
    });
  });

  describe('markClosing(走者完走→自動 stop 連動・current→closing)', () => {
    const completion = CompletionResult.withAnchor({
      actualStartTime: wallClock(anchor),
      completedAt: wallClock(completedIso),
      finalElapsed: duration(25 * 60),
      runnerResults: [
        { performerId: performerId('performer-1'), finishTime: duration(24 * 60) },
      ],
    });

    it('現在(current)を枠継続(closing)へ遷移しアンカー/完了吸収値を取り込む', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.markClosing('g1', completion);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const closingEntry = result.data.toSnapshot().entries[0];
      expect(closingEntry?.status).toBe('closing');
      expect(closingEntry?.actualStartTime).toBe(anchor);
      expect(closingEntry?.completedAt).toBe(completedIso);
      expect(closingEntry?.finalElapsedSeconds).toBe(25 * 60);
      expect(closingEntry?.runnerResults).toEqual([
        { performerId: 'performer-1', finishTimeSeconds: 24 * 60 },
      ]);
    });

    it('closing 遷移後は current が 0 件になり順序は保持される', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.markClosing('g1', completion);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g1', 'closing'],
        ['g2', 'scheduled'],
      ]);
      expect(currentCount(result.data)).toBe(0);
    });

    it('予定(scheduled)からの markClosing は不許可遷移で VALIDATION エラーを返す', () => {
      const schedule = createSchedule([entry('g1', 'scheduled')]);
      const result = schedule.markClosing('g1', completion);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('対象 gameId が存在しなければ NOT_FOUND', () => {
      const schedule = createSchedule([entry('g1', 'current')]);
      const result = schedule.markClosing('zzz', completion);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
    });
  });

  describe('advanceFromClosing(明示的 advance・closing→finished + 次の予定先頭→current)', () => {
    const completion = CompletionResult.withAnchor({
      actualStartTime: wallClock(anchor),
      completedAt: wallClock(completedIso),
      finalElapsed: duration(25 * 60),
    });

    it('枠継続(closing)を完了(finished)へ昇格させ吸収値を維持し、次の予定先頭を現在へ昇格させる', () => {
      const base = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      const closing = base.markClosing('g1', completion);
      if (!isOk(closing)) throw new Error('テスト前提崩れ: markClosing 失敗');
      const result = closing.data.advanceFromClosing('g1');
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g1', 'finished'],
        ['g2', 'current'],
      ]);
      // 昇格された finished は markClosing で取り込んだ吸収値を維持する。
      const finished = result.data.toSnapshot().entries[0];
      expect(finished?.actualStartTime).toBe(anchor);
      expect(finished?.completedAt).toBe(completedIso);
      expect(finished?.finalElapsedSeconds).toBe(25 * 60);
    });

    it('次の予定が無ければ closing→finished のみで現在不在(待機)になる', () => {
      const base = createSchedule([entry('g1', 'current')]);
      const closing = base.markClosing('g1', completion);
      if (!isOk(closing)) throw new Error('テスト前提崩れ: markClosing 失敗');
      const result = closing.data.advanceFromClosing('g1');
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([['g1', 'finished']]);
      expect(currentCount(result.data)).toBe(0);
    });

    it('closing 以外(現在)からの advanceFromClosing は VALIDATION', () => {
      const schedule = createSchedule([entry('g1', 'current')]);
      const result = schedule.advanceFromClosing('g1');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('対象 gameId が存在しなければ NOT_FOUND', () => {
      const schedule = createSchedule([entry('g1', 'current')]);
      const result = schedule.advanceFromClosing('zzz');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
    });
  });

  describe('revertFromClosing(timer:reopen 連動・closing→current 戻し)', () => {
    const completion = CompletionResult.withAnchor({
      actualStartTime: wallClock(anchor),
      completedAt: wallClock(completedIso),
      finalElapsed: duration(25 * 60),
    });

    it('枠継続(closing)を現在(current)へ戻し完了吸収値は破棄する', () => {
      const base = createSchedule([entry('g1', 'current')]);
      const closing = base.markClosing('g1', completion);
      if (!isOk(closing)) throw new Error('テスト前提崩れ: markClosing 失敗');
      const result = closing.data.revertFromClosing('g1');
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const reverted = result.data.toSnapshot().entries[0];
      expect(reverted?.status).toBe('current');
      expect(reverted?.actualStartTime).toBeUndefined();
      expect(reverted?.completedAt).toBeUndefined();
      expect(reverted?.finalElapsedSeconds).toBeUndefined();
    });

    it('closing+current の同時並存 DTO は active=1 不変条件違反として reconstruct が INVARIANT を返す', () => {
      // 同時占有は配信整合を破壊するため、復元時にも拒否する。
      const direct = LiveSchedule.reconstruct({
        entries: [
          {
            gameId: 'gc',
            status: 'closing',
            actualStartTime: anchor,
          },
          { gameId: 'gn', status: 'current' },
        ],
      });
      expect(isErr(direct)).toBe(true);
      if (isErr(direct)) expect(direct.error.code).toBe('INVARIANT');
    });

    it('closing 以外(現在)からの revertFromClosing は VALIDATION', () => {
      const schedule = createSchedule([entry('g1', 'current')]);
      const result = schedule.revertFromClosing('g1');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('対象 gameId が存在しなければ NOT_FOUND', () => {
      const schedule = createSchedule([entry('g1', 'current')]);
      const result = schedule.revertFromClosing('zzz');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
    });
  });

  describe('insertBackup', () => {
    it('予定エントリを指定位置に挿入し以降がずれ既存は不変', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.insertBackup('gx', 1, 60);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g1', 'current'],
        ['gx', 'scheduled'],
        ['g2', 'scheduled'],
      ]);
    });

    it('挿入位置が範囲外は VALIDATION エラーを返す', () => {
      const schedule = createSchedule([entry('g1', 'current')]);
      const result = schedule.insertBackup('gx', 5, 60);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('既存と重複する GameId は CONFLICT エラーを返す', () => {
      const schedule = createSchedule([entry('g1', 'current')]);
      const result = schedule.insertBackup('g1', 0, 60);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('CONFLICT');
    });

    it('gameId が空文字は VALIDATION エラーを返す', () => {
      const schedule = createSchedule([entry('g1', 'current')]);
      const result = schedule.insertBackup('', 0, 60);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('挿入後も現在は高々1件で元インスタンスは不変', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      // 現在(current)より前へは差し込めないため、末尾(current の後)を差し込み位置に採る。
      const result = schedule.insertBackup('gx', 2, 60);
      if (!isOk(result)) throw new Error('前提操作に失敗');
      expect(currentCount(result.data)).toBe(1);
      expect(result.data).not.toBe(schedule);
      expect(statuses(schedule)).toEqual([
        ['g1', 'current'],
        ['g2', 'scheduled'],
      ]);
    });

    it('現在(current)より前(index 0)へのバックアップ差し込みは tier 不変条件違反で VALIDATION', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.insertBackup('gx', 0, 60);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('完了(finished)より前(index 0)へのバックアップ差し込みも tier 不変条件違反で VALIDATION', () => {
      const schedule = createSchedule([
        finishedEntry('g1'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.insertBackup('gx', 0, 60);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('挿入された entry は isBackup=true を持つ(動的バックアップ挿入由来の識別)', () => {
      // backup pool 由来の entry は LiveSchedule 側の関心として永続化される。
      const schedule = createSchedule([entry('g1', 'current')]);
      const result = schedule.insertBackup('gx', 1, 60);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const inserted = result.data
        .toSnapshot()
        .entries.find((e) => e.gameId === 'gx');
      expect(inserted?.isBackup).toBe(true);
    });

    it('挿入された entry は渡された準備時間を prepTimeSeconds に持つ', () => {
      const schedule = createSchedule([entry('g1', 'current')]);
      const result = schedule.insertBackup('gx', 1, 300);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const inserted = result.data
        .toSnapshot()
        .entries.find((e) => e.gameId === 'gx');
      expect(inserted?.prepTimeSeconds).toBe(300);
    });

    it('準備時間が整数秒でなければ VALIDATION エラーを返す', () => {
      const schedule = createSchedule([entry('g1', 'current')]);
      const result = schedule.insertBackup('gx', 1, 60.5);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });

  describe('returnBackup', () => {
    it('予定のみの計画から予備枠を戻しても残る予定を現在に確定し永続化できる', () => {
      const schedule = createSchedule([
        { ...entry('backup', 'scheduled'), isBackup: true },
        entry('next', 'scheduled'),
      ]);
      const returned = schedule.returnBackup('backup');
      expect(isOk(returned)).toBe(true);
      if (!isOk(returned)) return;
      expect(isOk(LiveSchedule.reconstruct(returned.data.toSnapshot()))).toBe(true);
      expect(statuses(returned.data)).toEqual([['next', 'current']]);
    });

    it('予定状態のバックアップを順序から除き他の entry を保持する', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        { ...entry('g2', 'scheduled'), isBackup: true },
        entry('g3', 'scheduled'),
      ]);
      const result = schedule.returnBackup('g2');
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(statuses(result.data)).toEqual([['g1', 'current'], ['g3', 'scheduled']]);
    });

    it.each(['current', 'closing', 'finished', 'cancelled'] as const)(
      '%s 状態のバックアップは戻せない',
      (status) => {
        const params = status === 'finished'
          ? finishedEntry('g2')
          : status === 'closing'
            ? { ...entry('g2', status), actualStartTime: anchor }
            : entry('g2', status);
        const result = createSchedule([{ ...params, isBackup: true }]).returnBackup('g2');
        expect(isErr(result)).toBe(true);
        if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
      },
    );

    it('通常 entry と未登録 gameId は戻せない', () => {
      const schedule = createSchedule([entry('g2', 'scheduled')]);
      const regular = schedule.returnBackup('g2');
      const missing = schedule.returnBackup('g3');
      expect(isErr(regular)).toBe(true);
      expect(isErr(missing)).toBe(true);
      if (isErr(missing)) expect(missing.error.code).toBe('NOT_FOUND');
    });
  });

  describe('skip', () => {
    it('予定(scheduled)を中止(cancelled)へ遷移できる', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.skip('g2');
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g1', 'current'],
        ['g2', 'cancelled'],
      ]);
    });

    it('現在を中止すると次の予定が現在になる', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.skip('g1');
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g1', 'cancelled'],
        ['g2', 'current'],
      ]);
      expect(currentCount(result.data)).toBe(1);
    });

    it('完了(finished)の中止は不許可遷移で VALIDATION エラーを返す', () => {
      const schedule = createSchedule([finishedEntry('g1')]);
      const result = schedule.skip('g1');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('既に中止(cancelled)の中止は不許可遷移で VALIDATION エラーを返す', () => {
      const schedule = createSchedule([entry('g1', 'cancelled')]);
      const result = schedule.skip('g1');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('対象 gameId が存在しなければ NOT_FOUND エラーを返す', () => {
      const schedule = createSchedule([entry('g1', 'current')]);
      const result = schedule.skip('zzz');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
    });

    it('gameId が空文字は VALIDATION エラーを返す', () => {
      const schedule = createSchedule([entry('g1', 'current')]);
      const result = schedule.skip('');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });

  describe('unskip', () => {
    it('中止(cancelled)を予定(scheduled)へ復帰できる', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'cancelled'),
      ]);
      const result = schedule.unskip('g2');
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g1', 'current'],
        ['g2', 'scheduled'],
      ]);
    });

    it('中止(cancelled)以外への取消は VALIDATION エラーを返す', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      const fromScheduled = schedule.unskip('g2');
      const fromCurrent = schedule.unskip('g1');
      expect(isErr(fromScheduled)).toBe(true);
      if (isErr(fromScheduled)) expect(fromScheduled.error.code).toBe('VALIDATION');
      expect(isErr(fromCurrent)).toBe(true);
      if (isErr(fromCurrent)) expect(fromCurrent.error.code).toBe('VALIDATION');
    });

    it('対象 gameId が存在しなければ NOT_FOUND エラーを返す', () => {
      const schedule = createSchedule([entry('g1', 'cancelled')]);
      const result = schedule.unskip('zzz');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
    });
  });

  describe('reorder', () => {
    it('scheduled 同士は入替え可能で、非 scheduled(finished/current)は位置固定・状態も保持する', () => {
      const schedule = createSchedule([
        finishedEntry('g1'),
        entry('g2', 'current'),
        entry('g3', 'scheduled'),
        entry('g4', 'scheduled'),
      ]);
      // g3/g4(scheduled)のみ入替え、g1(finished)/g2(current)は位置固定。
      const result = schedule.reorder(['g1', 'g2', 'g4', 'g3']);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g1', 'finished'],
        ['g2', 'current'],
        ['g4', 'scheduled'],
        ['g3', 'scheduled'],
      ]);
      expect(currentCount(result.data)).toBe(1);
    });

    it('現在(current)を動かす並べ替えは tier 不変条件違反で VALIDATION(履歴改竄・時系列矛盾を拒否)', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
        entry('g3', 'scheduled'),
      ]);
      const result = schedule.reorder(['g3', 'g1', 'g2']);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('完了(finished)を動かす並べ替えも VALIDATION(完了済みの時系列は固定)', () => {
      const schedule = createSchedule([
        finishedEntry('g1'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.reorder(['g2', 'g1']);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('集合に過不足があれば VALIDATION エラーを返す', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.reorder(['g1']);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });

  describe('overridePrepTime', () => {
    it('準備時間(正)の手動上書きを overridePrepTime フィールドに反映する', () => {
      const schedule = createSchedule([entry('g1', 'scheduled')]);
      const result = schedule.overridePrepTime('g1', 300);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toSnapshot().entries[0]?.overridePrepTimeSeconds).toBe(
        300,
      );
      // prepTime(既定/計算値)は触らない: Calculator は override 値を優先採用する。
      expect(result.data.toSnapshot().entries[0]?.prepTimeSeconds).toBeUndefined();
    });

    it('準備時間に負値(前倒し)を上書きできる', () => {
      const schedule = createSchedule([entry('g1', 'scheduled')]);
      const result = schedule.overridePrepTime('g1', -120);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toSnapshot().entries[0]?.overridePrepTimeSeconds).toBe(
        -120,
      );
    });

    it('既定/計算値の prepTime を保持したまま override マーカーを設定する', () => {
      const schedule = createSchedule([
        { gameId: 'g1', status: 'scheduled', prepTimeSeconds: 60 },
      ]);
      const result = schedule.overridePrepTime('g1', 300);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const target = result.data.toSnapshot().entries[0];
      expect(target?.overridePrepTimeSeconds).toBe(300);
      expect(target?.prepTimeSeconds).toBe(60);
    });

    it('非整数秒は VALIDATION エラーを返す', () => {
      const schedule = createSchedule([entry('g1', 'scheduled')]);
      const result = schedule.overridePrepTime('g1', 1.5);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('対象 gameId が存在しなければ NOT_FOUND エラーを返す', () => {
      const schedule = createSchedule([entry('g1', 'scheduled')]);
      const result = schedule.overridePrepTime('zzz', 300);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
    });

    it('元インスタンスは不変である', () => {
      const schedule = createSchedule([entry('g1', 'scheduled')]);
      const result = schedule.overridePrepTime('g1', 300);
      if (!isOk(result)) throw new Error('前提操作に失敗');
      expect(result.data).not.toBe(schedule);
      expect(
        schedule.toSnapshot().entries[0]?.overridePrepTimeSeconds,
      ).toBeUndefined();
    });
  });

  describe('clearOverridePrepTime', () => {
    // override が設定された状態で生成する(reconstruct 経由で overridePrepTime を仕込む)。
    const scheduleWithOverridePrepTime = (gameId: string): LiveSchedule =>
      createSchedule([
        {
          gameId,
          status: 'scheduled',
          prepTimeSeconds: 60,
          overridePrepTimeSeconds: 300,
        },
      ]);

    it('overridePrepTime を undefined に戻し snapshot から消える', () => {
      const schedule = scheduleWithOverridePrepTime('g1');
      const result = schedule.clearOverridePrepTime('g1');
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const target = result.data
        .toSnapshot()
        .entries.find((e) => e.gameId === 'g1');
      expect(target?.overridePrepTimeSeconds).toBeUndefined();
      // prepTime(既定/計算値)等の他フィールドは保持される(override マーカーだけを外す責務)。
      expect(target?.prepTimeSeconds).toBe(60);
    });

    it('対象 gameId が存在しなければ NOT_FOUND エラーを返す', () => {
      const schedule = scheduleWithOverridePrepTime('g1');
      const result = schedule.clearOverridePrepTime('zzz');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
    });

    it('既に override 未設定でも ok を返す(べき等・現状維持)', () => {
      const schedule = createSchedule([entry('g1', 'scheduled')]);
      const result = schedule.clearOverridePrepTime('g1');
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const target = result.data
        .toSnapshot()
        .entries.find((e) => e.gameId === 'g1');
      expect(target?.overridePrepTimeSeconds).toBeUndefined();
    });
  });

  describe('overrideScheduledTime', () => {
    const iso = '2026-06-21T12:00:00+09:00';

    it('overrideScheduledTime マーカーのみを立て scheduledStartTime(既定/計算値)は触らない(マーカー単存・元値不変)', () => {
      // prep 側と対称: override 設定はマーカー単存。Calculator は effective = override ?? 既定値で seed を選択する。
      const schedule = createSchedule([entry('g1', 'scheduled')]);
      const result = schedule.overrideScheduledTime('g1', iso);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const target = result.data.toSnapshot().entries[0];
      expect(target?.overrideScheduledTime).toBe(iso);
      // 既定/計算値は不変(既存値が無ければ undefined のまま)。
      expect(target?.scheduledStartTime).toBeUndefined();
    });

    it('toSnapshot/reconstruct を往復しても override マーカーが保持される(round-trip)', () => {
      // 設定→DTO→復元→DTO の往復でマーカー単存が永続化境界を越えて維持されることを担保する。
      // 不変条件(entries > 0 ⇒ current 1 件)を満たすため対象 entry を current に置く
      // (override マーカーの保持は status と独立に検証できる)。
      const schedule = createSchedule([entry('g1', 'current')]);
      const applied = schedule.overrideScheduledTime('g1', iso);
      if (!isOk(applied)) throw new Error('前提操作に失敗');
      const snapshot = applied.data.toSnapshot();
      const restored = LiveSchedule.reconstruct(snapshot);
      expect(isOk(restored)).toBe(true);
      if (!isOk(restored)) return;
      const target = restored.data.toSnapshot().entries[0];
      expect(target?.overrideScheduledTime).toBe(iso);
      // 元値(scheduledStartTime)は触れていないため undefined のまま維持される。
      expect(target?.scheduledStartTime).toBeUndefined();
    });

    it('解釈不能な ISO 文字列は VALIDATION エラーを返す', () => {
      const schedule = createSchedule([entry('g1', 'scheduled')]);
      const result = schedule.overrideScheduledTime('g1', 'not-a-valid-iso');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('対象 gameId が存在しなければ NOT_FOUND エラーを返す', () => {
      const schedule = createSchedule([entry('g1', 'scheduled')]);
      const result = schedule.overrideScheduledTime('zzz', iso);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
    });
  });

  describe('clearOverride', () => {
    const iso = '2026-06-21T12:00:00+09:00';

    // override が設定された状態で生成する(reconstruct 経由で overrideScheduledTime を仕込む)。
    const scheduleWithOverride = (gameId: string): LiveSchedule =>
      createSchedule([
        {
          gameId,
          status: 'scheduled',
          scheduledStartTime: iso,
          overrideScheduledTime: iso,
        },
      ]);

    it('overrideScheduledTime を undefined に戻し snapshot から消える', () => {
      const schedule = scheduleWithOverride('g1');
      const result = schedule.clearOverride('g1');
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const target = result.data
        .toSnapshot()
        .entries.find((e) => e.gameId === 'g1');
      expect(target?.overrideScheduledTime).toBeUndefined();
      // scheduledStartTime 等の他フィールドは保持される(override マーカーだけを外す責務)。
      expect(target?.scheduledStartTime).toBe(iso);
    });

    it('対象 gameId が存在しなければ NOT_FOUND エラーを返す', () => {
      const schedule = scheduleWithOverride('g1');
      const result = schedule.clearOverride('zzz');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
    });

    it('既に override 未設定でも ok を返す(べき等・現状維持)', () => {
      const schedule = createSchedule([entry('g1', 'scheduled')]);
      const result = schedule.clearOverride('g1');
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      // override が無い状態の snapshot は元と同等(キー自体が無い)。
      const target = result.data
        .toSnapshot()
        .entries.find((e) => e.gameId === 'g1');
      expect(target?.overrideScheduledTime).toBeUndefined();
    });

    it('設定→解除を往復しても reconstruct でマーカーが undefined になる(round-trip)', () => {
      // overrideScheduledTime でマーカー単存を立て、clearOverride で外し reconstruct する。
      // 永続化境界(toSnapshot/reconstruct)を越えてマーカー解除が維持されることと、既定/計算値の
      // scheduledStartTime に副作用が無いこと(元値不変)を担保する。
      // 不変条件(entries > 0 ⇒ current 1 件)を満たすため対象 entry を current に置く
      // (override マーカー解除の保持は status と独立に検証できる)。
      const schedule = createSchedule([entry('g1', 'current')]);
      const applied = schedule.overrideScheduledTime('g1', iso);
      if (!isOk(applied)) throw new Error('前提操作(設定)に失敗');
      const cleared = applied.data.clearOverride('g1');
      if (!isOk(cleared)) throw new Error('前提操作(解除)に失敗');
      const restored = LiveSchedule.reconstruct(cleared.data.toSnapshot());
      expect(isOk(restored)).toBe(true);
      if (!isOk(restored)) return;
      const target = restored.data
        .toSnapshot()
        .entries.find((e) => e.gameId === 'g1');
      expect(target?.overrideScheduledTime).toBeUndefined();
      // override 設定で実値を巻き込まないため、元 entry に既定値が無ければ undefined のまま。
      expect(target?.scheduledStartTime).toBeUndefined();
    });
  });

  describe('ensureCurrent(不変条件 [entries > 0 ⇒ current 1 件] の自動回復)', () => {
    it('current 不在 + scheduled 存在のとき先頭 scheduled を current に昇格する', () => {
      // create は current 0 件を許容するが、ensureCurrent で先頭 scheduled を立てれば reconstruct を通る状態へ回復する。
      const schedule = createSchedule([
        entry('g1', 'scheduled'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.ensureCurrent();
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g1', 'current'],
        ['g2', 'scheduled'],
      ]);
      expect(currentCount(result.data)).toBe(1);
    });

    it('current 不在 + scheduled が中間にあるとき順序を保ちつつ先頭 scheduled(=途中位置)を current に昇格する', () => {
      // 先頭が finished 等のとき、後ろにある先頭 scheduled が昇格対象になる(順序基準・状態基準ではない)。
      const schedule = createSchedule([
        finishedEntry('g0'),
        entry('g1', 'scheduled'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.ensureCurrent();
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g0', 'finished'],
        ['g1', 'current'],
        ['g2', 'scheduled'],
      ]);
    });

    it('既に current が存在する場合は no-op(冪等・現状の current を維持)', () => {
      const schedule = createSchedule([
        entry('g1', 'current'),
        entry('g2', 'scheduled'),
      ]);
      const result = schedule.ensureCurrent();
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g1', 'current'],
        ['g2', 'scheduled'],
      ]);
    });

    it('entries 空のときは no-op(待機相当・不変条件は entries > 0 のみに発火)', () => {
      const schedule = createSchedule([]);
      const result = schedule.ensureCurrent();
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toSnapshot().entries).toEqual([]);
    });

    it('scheduled が無い(全 finished/cancelled)ときは no-op(昇格対象不在・回復不可)', () => {
      // 全完了/中止の状態には ensureCurrent の責務範囲外。application 層が schedule 終了処理を判断する。
      const schedule = createSchedule([
        finishedEntry('g0'),
        entry('g1', 'cancelled'),
      ]);
      const result = schedule.ensureCurrent();
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(statuses(result.data)).toEqual([
        ['g0', 'finished'],
        ['g1', 'cancelled'],
      ]);
      expect(currentCount(result.data)).toBe(0);
    });

    it('昇格後の状態は reconstruct を通過する(回復経路の往復証跡)', () => {
      // ensureCurrent → toSnapshot → reconstruct が成功することで「ensureCurrent は INVARIANT を確実に解消する」契約を担保する。
      const schedule = createSchedule([
        entry('g1', 'scheduled'),
        entry('g2', 'scheduled'),
      ]);
      const ensured = schedule.ensureCurrent();
      if (!isOk(ensured)) throw new Error('前提操作に失敗');
      const restored = LiveSchedule.reconstruct(ensured.data.toSnapshot());
      expect(isOk(restored)).toBe(true);
    });

    it('元インスタンスは不変である(no-op 以外の昇格パス)', () => {
      const schedule = createSchedule([entry('g1', 'scheduled')]);
      const result = schedule.ensureCurrent();
      if (!isOk(result)) throw new Error('前提操作に失敗');
      expect(result.data).not.toBe(schedule);
      // 元インスタンスは scheduled のまま不変。
      expect(statuses(schedule)).toEqual([['g1', 'scheduled']]);
    });

    it('closing が存在する場合は no-op(closing が active を担い current は不要)', () => {
      // 走者完走→自動 stop 後の枠継続中は current 0 件が正常状態。
      // ensureCurrent が scheduled を current に昇格させると closing と並存して active 2 件になり破綻する。
      const closing = LiveSchedule.reconstruct({
        entries: [
          {
            gameId: 'g1',
            status: 'closing',
            actualStartTime: anchor,
            finalElapsedSeconds: 25 * 60,
          },
          { gameId: 'g2', status: 'scheduled' },
          { gameId: 'g3', status: 'scheduled' },
        ],
      });
      if (!isOk(closing)) throw new Error('テスト前提崩れ: reconstruct 失敗');
      const result = closing.data.ensureCurrent();
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      // closing のまま・scheduled は scheduled のまま(昇格させない)
      expect(result.data.toSnapshot().entries.map((e) => e.status)).toEqual([
        'closing',
        'scheduled',
        'scheduled',
      ]);
      expect(currentCount(result.data)).toBe(0);
    });
  });
});

describe('配信枠の単一占有', () => {
  it.each(['move', 'advance'] as const)('枠継続からの %s は旧枠を確定して復元可能な次枠を返す', (operation) => {
    const schedule = createSchedule([
      { ...finishedEntry('g1'), status: 'closing', completedAt: completedIso },
      entry('g2', 'scheduled'),
    ]);
    const result = operation === 'move' ? schedule.moveTo('g2', false) : schedule.advanceToNext(false);
    if (!isOk(result)) throw new Error('進行変更に失敗');
    expect(statuses(result.data)).toEqual([['g1', 'finished'], ['g2', 'current']]);
    expect(isOk(LiveSchedule.reconstruct(result.data.toSnapshot()))).toBe(true);
    expect(result.data.toSnapshot().entries[0]?.completedAt).toBe(completedIso);
  });

  it('新規生成も枠継続と現在の同時占有を拒否する', () => {
    const result = LiveSchedule.create({ entries: [
      { ...finishedEntry('g1'), status: 'closing' }, entry('g2', 'current'),
    ] });
    expect(isErr(result)).toBe(true);
  });
});

it('取込予定を更新しても手動上書きと進行済みおよびバックアップを維持する', () => {
  const schedule = createSchedule([
    { gameId: 'g1', status: 'current', scheduledStartTime: anchor, prepTimeSeconds: 10 },
    { gameId: 'g2', status: 'scheduled', scheduledStartTime: anchor, prepTimeSeconds: 20,
      overrideScheduledTime: completedIso, overridePrepTimeSeconds: 0 },
    { gameId: 'g3', status: 'scheduled', isBackup: true, prepTimeSeconds: 30 },
  ]);
  const refreshed = schedule.refreshImportedPlans([
    { gameId: 'g1', scheduledStartTime: completedIso, prepTimeSeconds: 100 },
    { gameId: 'g2', prepTimeSeconds: -10 },
    { gameId: 'g3', scheduledStartTime: completedIso, prepTimeSeconds: 300 },
    { gameId: 'g4', scheduledStartTime: completedIso, prepTimeSeconds: 40 },
  ]);
  if (!isOk(refreshed)) throw new Error('取込予定の更新に失敗');
  expect(refreshed.data.toSnapshot().entries).toEqual([
    { gameId: 'g1', status: 'current', scheduledStartTime: anchor, prepTimeSeconds: 10 },
    { gameId: 'g2', status: 'scheduled', prepTimeSeconds: -10,
      overrideScheduledTime: completedIso, overridePrepTimeSeconds: 0 },
    { gameId: 'g3', status: 'scheduled', isBackup: true, prepTimeSeconds: 30 },
    { gameId: 'g4', status: 'scheduled', scheduledStartTime: completedIso, prepTimeSeconds: 40 },
  ]);
});

it('取込予定に重複ゲームがあれば進行を変更せず拒否する', () => {
  const schedule = createSchedule([entry('g1', 'current')]);
  const result = schedule.refreshImportedPlans([
    { gameId: 'g2', prepTimeSeconds: 10 }, { gameId: 'g2', prepTimeSeconds: 20 },
  ]);
  expect(isErr(result)).toBe(true);
  if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
  expect(statuses(schedule)).toEqual([['g1', 'current']]);
});
