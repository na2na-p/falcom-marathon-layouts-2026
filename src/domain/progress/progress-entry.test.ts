import { describe, expect, it } from 'vitest';

import type { PerformerId } from '@/domain/performer/performer-id';
import { createPerformerId } from '@/domain/performer/performer-id';
import type {
  CreateProgressEntryParams,
  ProgressEntryDTO,
} from '@/domain/progress/progress-entry';
import { ProgressEntry } from '@/domain/progress/progress-entry';
import { CompletionResult } from '@/domain/run/completion-result';
import { isErr, isOk } from '@/domain/shared/result';
import type { Duration } from '@/domain/time/duration';
import { createDuration } from '@/domain/time/duration';
import { createPrepTime } from '@/domain/time/prep-time';
import { createScheduledStartTime } from '@/domain/time/scheduled-start-time';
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

// 予定状態の最小有効パラメータ。各テストで一部を上書きして不変条件を検証する。
const scheduledParams = (
  overrides: Partial<CreateProgressEntryParams> = {},
): CreateProgressEntryParams => ({
  gameId: 'game-001',
  status: 'scheduled',
  ...overrides,
});

describe('ProgressEntry', () => {
  describe('create', () => {
    it('最小パラメータ(gameId/status)から生成し toSnapshot で取り出せる', () => {
      const result = ProgressEntry.create(scheduledParams());
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const dto = result.data.toSnapshot();
      expect(dto.gameId).toBe('game-001');
      expect(dto.status).toBe('scheduled');
      // 任意項目は未指定なのでキー自体を省略する。
      expect(dto.scheduledStartTime).toBeUndefined();
      expect(dto.prepTimeSeconds).toBeUndefined();
      expect(dto.actualStartTime).toBeUndefined();
      expect(dto.finalElapsedSeconds).toBeUndefined();
      expect(dto.runnerResults).toBeUndefined();
    });

    it('開始予定時刻と準備時間(上書き)を保持できる', () => {
      const result = ProgressEntry.create(
        scheduledParams({
          scheduledStartTime: anchor,
          prepTimeSeconds: 9 * 60,
        }),
      );
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const dto = result.data.toSnapshot();
      expect(dto.scheduledStartTime).toBe(anchor);
      expect(dto.prepTimeSeconds).toBe(9 * 60);
    });

    it('overrideScheduledTime を保持し DTO/getter から取り出せる', () => {
      const result = ProgressEntry.create(
        scheduledParams({
          scheduledStartTime: anchor,
          overrideScheduledTime: anchor,
        }),
      );
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.overrideScheduledTime).toBe(anchor);
      expect(result.data.toSnapshot().overrideScheduledTime).toBe(anchor);
    });

    it('overrideScheduledTime が ISO として不正なら VALIDATION エラーを返す', () => {
      const result = ProgressEntry.create(
        scheduledParams({ overrideScheduledTime: 'not-an-iso' }),
      );
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('overridePrepTime を保持し DTO/getter から取り出せる', () => {
      // 再計算で潰さないための override マーカーとして prepTime とは別フィールドで保持する。
      const result = ProgressEntry.create(
        scheduledParams({ overridePrepTimeSeconds: 9 * 60 }),
      );
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.overridePrepTime).toBe(9 * 60);
      expect(result.data.toSnapshot().overridePrepTimeSeconds).toBe(9 * 60);
    });

    it('overridePrepTime が非整数秒なら VALIDATION エラーを返す', () => {
      const result = ProgressEntry.create(
        scheduledParams({ overridePrepTimeSeconds: 1.5 }),
      );
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('負の準備時間(前倒し)を保持できる', () => {
      const result = ProgressEntry.create(
        scheduledParams({ prepTimeSeconds: -(5 * 60) }),
      );
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toSnapshot().prepTimeSeconds).toBe(-(5 * 60));
    });

    it('gameId が空文字の場合は VALIDATION エラーを返す', () => {
      const result = ProgressEntry.create(scheduledParams({ gameId: '' }));
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('列挙外の status は VALIDATION エラーを返す', () => {
      const result = ProgressEntry.create(scheduledParams({ status: 'pending' }));
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('finished で生成する場合はアンカー(実開始時刻)が必須', () => {
      const result = ProgressEntry.create(
        scheduledParams({ status: 'finished' }),
      );
      expect(isErr(result)).toBe(true);
      if (isErr(result)) {
        expect(result.error.code).toBe('VALIDATION');
        expect(result.error.message).toContain('アンカー');
      }
    });

    it('finished はアンカー/最終経過/走者結果を伴って生成できる', () => {
      const result = ProgressEntry.create(
        scheduledParams({
          status: 'finished',
          actualStartTime: anchor,
          finalElapsedSeconds: 25 * 60,
          runnerResults: [
            { performerId: 'performer-1', finishTimeSeconds: 24 * 60 },
          ],
        }),
      );
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const dto = result.data.toSnapshot();
      expect(dto.actualStartTime).toBe(anchor);
      expect(dto.finalElapsedSeconds).toBe(25 * 60);
      expect(dto.runnerResults).toEqual([
        { performerId: 'performer-1', finishTimeSeconds: 24 * 60 },
      ]);
    });

    it('finished は壁時計の完了瞬間(completedAt)を伴って生成できる', () => {
      const result = ProgressEntry.create(
        scheduledParams({
          status: 'finished',
          actualStartTime: anchor,
          completedAt: completedIso,
        }),
      );
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.completedAt).toBe(completedIso);
      expect(result.data.toSnapshot().completedAt).toBe(completedIso);
    });

    it('completedAt が ISO として不正なら VALIDATION エラーを返す', () => {
      const result = ProgressEntry.create(
        scheduledParams({
          status: 'finished',
          actualStartTime: anchor,
          completedAt: 'not-an-iso',
        }),
      );
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('finished 以外で完了吸収値を指定すると VALIDATION エラーを返す', () => {
      const result = ProgressEntry.create(
        scheduledParams({ actualStartTime: anchor }),
      );
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('finished 以外で completedAt を指定すると VALIDATION エラーを返す', () => {
      const result = ProgressEntry.create(
        scheduledParams({ completedAt: completedIso }),
      );
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('最終経過が負の場合は VALIDATION エラーを返す(非負の不変条件)', () => {
      const result = ProgressEntry.create(
        scheduledParams({
          status: 'finished',
          actualStartTime: anchor,
          finalElapsedSeconds: -1,
        }),
      );
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('走者結果の完了タイムが負の場合は VALIDATION エラーを返す', () => {
      const result = ProgressEntry.create(
        scheduledParams({
          status: 'finished',
          actualStartTime: anchor,
          runnerResults: [
            { performerId: 'performer-1', finishTimeSeconds: -1 },
          ],
        }),
      );
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });

  describe('transitionTo', () => {
    const scheduled = (): ProgressEntry => {
      const result = ProgressEntry.create(scheduledParams());
      if (!isOk(result)) throw new Error('テスト前提の生成に失敗');
      return result.data;
    };

    it('予定->現在の許可遷移は成功する', () => {
      const result = scheduled().transitionTo('current');
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(result.data.status).toBe('current');
    });

    it('予定->完了の直行は許可されず VALIDATION エラーを返す', () => {
      // アンカーを伴っても遷移自体が不許可。
      const result = scheduled().transitionTo(
        'finished',
        CompletionResult.withAnchor({
          actualStartTime: wallClock(anchor),
          completedAt: wallClock(completedIso),
        }),
      );
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('同一状態への遷移(予定->予定)は許可されない', () => {
      const result = scheduled().transitionTo('scheduled');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('現在->完了はアンカー必須で、伴えば完了吸収値を保持する', () => {
      const current = scheduled().transitionTo('current');
      expect(isOk(current)).toBe(true);
      if (!isOk(current)) return;

      const withoutAnchor = current.data.transitionTo('finished');
      expect(isErr(withoutAnchor)).toBe(true);
      if (isErr(withoutAnchor)) {
        expect(withoutAnchor.error.code).toBe('VALIDATION');
        expect(withoutAnchor.error.message).toContain('アンカー');
      }

      const finished = current.data.transitionTo(
        'finished',
        CompletionResult.withAnchor({
          actualStartTime: wallClock(anchor),
          completedAt: wallClock(completedIso),
          finalElapsed: duration(30 * 60),
          runnerResults: [
            {
              performerId: performerId('performer-1'),
              finishTime: duration(29 * 60),
            },
          ],
        }),
      );
      expect(isOk(finished)).toBe(true);
      if (!isOk(finished)) return;
      const dto = finished.data.toSnapshot();
      expect(dto.status).toBe('finished');
      expect(dto.actualStartTime).toBe(anchor);
      expect(dto.completedAt).toBe(completedIso);
      expect(dto.finalElapsedSeconds).toBe(30 * 60);
      expect(dto.runnerResults).toHaveLength(1);
    });

    it('完了->現在へ巻き戻すと完了吸収値が破棄される', () => {
      const current = scheduled().transitionTo('current');
      if (!isOk(current)) throw new Error('前提遷移に失敗');
      const finished = current.data.transitionTo(
        'finished',
        CompletionResult.withAnchor({
          actualStartTime: wallClock(anchor),
          completedAt: wallClock(completedIso),
          finalElapsed: duration(30 * 60),
        }),
      );
      if (!isOk(finished)) throw new Error('前提遷移に失敗');

      const rolledBack = finished.data.transitionTo('current');
      expect(isOk(rolledBack)).toBe(true);
      if (!isOk(rolledBack)) return;
      const dto = rolledBack.data.toSnapshot();
      expect(dto.status).toBe('current');
      expect(dto.actualStartTime).toBeUndefined();
      expect(dto.completedAt).toBeUndefined();
      expect(dto.finalElapsedSeconds).toBeUndefined();
      expect(dto.runnerResults).toBeUndefined();
    });

    it('枠継続->完了の completion 省略昇格で completedAt を含む吸収値を保持する', () => {
      const current = scheduled().transitionTo('current');
      if (!isOk(current)) throw new Error('前提遷移に失敗');
      const closing = current.data.transitionTo(
        'closing',
        CompletionResult.withAnchor({
          actualStartTime: wallClock(anchor),
          completedAt: wallClock(completedIso),
          finalElapsed: duration(25 * 60),
        }),
      );
      if (!isOk(closing)) throw new Error('前提遷移に失敗');

      const promoted = closing.data.transitionTo('finished');
      expect(isOk(promoted)).toBe(true);
      if (!isOk(promoted)) return;
      const dto = promoted.data.toSnapshot();
      expect(dto.status).toBe('finished');
      expect(dto.actualStartTime).toBe(anchor);
      expect(dto.completedAt).toBe(completedIso);
      expect(dto.finalElapsedSeconds).toBe(25 * 60);
    });

    it('完了以外への遷移に完了吸収値を渡すと VALIDATION エラーを返す', () => {
      const result = scheduled().transitionTo(
        'cancelled',
        CompletionResult.withAnchor({
          actualStartTime: wallClock(anchor),
          completedAt: wallClock(completedIso),
        }),
      );
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('遷移しても元インスタンスは不変である', () => {
      const entry = scheduled();
      const moved = entry.transitionTo('current');
      expect(isOk(moved)).toBe(true);
      if (!isOk(moved)) return;
      expect(moved.data).not.toBe(entry);
      expect(entry.status).toBe('scheduled');
    });
  });

  describe('withScheduledStartTime', () => {
    const scheduled = (): ProgressEntry => {
      const result = ProgressEntry.create(scheduledParams());
      if (!isOk(result)) throw new Error('テスト前提の生成に失敗');
      return result.data;
    };

    it('開始予定時刻のみ差し替えた新インスタンスを返し、元は不変', () => {
      const time = createScheduledStartTime(anchor);
      if (!isOk(time)) throw new Error('前提 VO 生成に失敗');
      const entry = scheduled();
      const updated = entry.withScheduledStartTime(time.data);
      expect(updated).not.toBe(entry);
      expect(updated.toSnapshot().scheduledStartTime).toBe(anchor);
      expect(entry.toSnapshot().scheduledStartTime).toBeUndefined();
    });
  });

  describe('withOverrideScheduledTime / withClearedOverrideScheduledTime', () => {
    const scheduled = (): ProgressEntry => {
      const result = ProgressEntry.create(scheduledParams());
      if (!isOk(result)) throw new Error('テスト前提の生成に失敗');
      return result.data;
    };

    it('開始予定時刻の手動上書きは overrideScheduledTime マーカーのみ更新する(マーカー単存・元値不変)', () => {
      // prep 側と対称: override 設定はマーカーのみ。既定/計算値の scheduledStartTime は触らない。
      // Calculator は effective = override ?? scheduledStartTime で seed を選択するため実値書き戻し不要。
      const time = createScheduledStartTime(anchor);
      if (!isOk(time)) throw new Error('前提 VO 生成に失敗');
      const entry = scheduled();
      const updated = entry.withOverrideScheduledTime(time.data);
      expect(updated).not.toBe(entry);
      const dto = updated.toSnapshot();
      // マーカー(overrideScheduledTime)だけが立つ。
      expect(dto.overrideScheduledTime).toBe(anchor);
      // 既定/計算値の scheduledStartTime は触らない(元値不変)。
      expect(dto.scheduledStartTime).toBeUndefined();
      // 元インスタンスは不変。
      const original = entry.toSnapshot();
      expect(original.scheduledStartTime).toBeUndefined();
      expect(original.overrideScheduledTime).toBeUndefined();
    });

    it('既存の scheduledStartTime がある場合も上書き時に実値は不変(マーカー単存)', () => {
      // override 設定で実値を巻き込まないことを担保する(現状の prep と完全対称)。
      const originalIso = '2026-06-21T10:00:00+09:00';
      const overrideIso = '2026-06-21T12:00:00+09:00';
      const overrideTime = createScheduledStartTime(overrideIso);
      if (!isOk(overrideTime)) throw new Error('前提 VO 生成に失敗');
      const created = ProgressEntry.create(
        scheduledParams({ scheduledStartTime: originalIso }),
      );
      if (!isOk(created)) throw new Error('前提 entry 生成に失敗');
      const updated = created.data.withOverrideScheduledTime(overrideTime.data);
      const dto = updated.toSnapshot();
      expect(dto.overrideScheduledTime).toBe(overrideIso);
      // 既定/計算値は不変(再計算で潰さない override マーカー方針)。
      expect(dto.scheduledStartTime).toBe(originalIso);
    });

    it('上書きを解除した新インスタンスを返し、scheduledStartTime は維持する', () => {
      // 再計算で seed として尊重される override マーカー(overrideScheduledTime)のみを undefined に戻し、
      // 実値の scheduledStartTime は保持する(計算結果は再計算 UseCase の責務)。
      const created = ProgressEntry.create(
        scheduledParams({
          scheduledStartTime: anchor,
          overrideScheduledTime: anchor,
        }),
      );
      if (!isOk(created)) throw new Error('テスト前提の生成に失敗');
      const cleared = created.data.withClearedOverrideScheduledTime();
      const dto = cleared.toSnapshot();
      expect(dto.overrideScheduledTime).toBeUndefined();
      expect(dto.scheduledStartTime).toBe(anchor);
    });
  });

  describe('withOverridePrepTime / withClearedOverridePrepTime', () => {
    const scheduled = (): ProgressEntry => {
      const result = ProgressEntry.create(scheduledParams());
      if (!isOk(result)) throw new Error('テスト前提の生成に失敗');
      return result.data;
    };

    it('準備時間の手動上書きのみ差し替えた新インスタンスを返し、元は不変', () => {
      const prep = createPrepTime(300);
      if (!isOk(prep)) throw new Error('前提 VO 生成に失敗');
      const entry = scheduled();
      const updated = entry.withOverridePrepTime(prep.data);
      expect(updated).not.toBe(entry);
      expect(updated.toSnapshot().overridePrepTimeSeconds).toBe(300);
      // prepTime(既定/計算値)は触らない: override マーカーだけを差し替える責務。
      expect(updated.toSnapshot().prepTimeSeconds).toBeUndefined();
      expect(entry.toSnapshot().overridePrepTimeSeconds).toBeUndefined();
    });

    it('上書きを解除した新インスタンスを返し、prepTime は維持する', () => {
      const created = ProgressEntry.create(
        scheduledParams({
          prepTimeSeconds: 60,
          overridePrepTimeSeconds: 300,
        }),
      );
      if (!isOk(created)) throw new Error('テスト前提の生成に失敗');
      const cleared = created.data.withClearedOverridePrepTime();
      const dto = cleared.toSnapshot();
      expect(dto.overridePrepTimeSeconds).toBeUndefined();
      // 既定/計算値の prepTime は維持する(override マーカーだけ外す責務)。
      expect(dto.prepTimeSeconds).toBe(60);
    });
  });

  describe('isBackup', () => {
    it('未指定なら既定 false(schedule)を保持し、DTO ではキーを省略する', () => {
      const result = ProgressEntry.create(scheduledParams());
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.isBackup).toBe(false);
      expect(result.data.toSnapshot().isBackup).toBeUndefined();
    });

    it('isBackup=true を指定するとそのまま保持し DTO にもキーを出力する', () => {
      const result = ProgressEntry.create(scheduledParams({ isBackup: true }));
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.isBackup).toBe(true);
      expect(result.data.toSnapshot().isBackup).toBe(true);
    });

    it('transitionTo を経ても isBackup は entry 種別として保持される', () => {
      // backup pool 由来であることは進行状態 (scheduled→current→finished) と独立な属性。
      const created = ProgressEntry.create(scheduledParams({ isBackup: true }));
      if (!isOk(created)) throw new Error('テスト前提の生成に失敗');
      const current = created.data.transitionTo('current');
      expect(isOk(current)).toBe(true);
      if (!isOk(current)) return;
      expect(current.data.isBackup).toBe(true);
      const finished = current.data.transitionTo(
        'finished',
        CompletionResult.withAnchor({
          actualStartTime: wallClock(anchor),
          completedAt: wallClock(completedIso),
        }),
      );
      expect(isOk(finished)).toBe(true);
      if (!isOk(finished)) return;
      expect(finished.data.isBackup).toBe(true);
    });
  });
});

it('入力の走者結果を後から変更しても確定結果は変わらない', () => {
  const params: ProgressEntryDTO = {
    gameId: 'game-001', status: 'finished', actualStartTime: anchor, completedAt: completedIso,
    finalElapsedSeconds: 1800,
    runnerResults: [{ performerId: 'runner-1', finishTimeSeconds: 1800 }],
  };
  const result = ProgressEntry.create(params);
  if (!isOk(result)) throw new Error(result.error.message);
  const results = params.runnerResults;
  const runner = results?.[0];
  if (runner === undefined || results === undefined) throw new Error('走者結果がありません');
  Reflect.set(runner, 'finishTimeSeconds', 1);
  Reflect.set(results, 'length', 0);
  expect(result.data.toSnapshot().runnerResults?.[0]?.finishTimeSeconds).toBe(1800);
});
