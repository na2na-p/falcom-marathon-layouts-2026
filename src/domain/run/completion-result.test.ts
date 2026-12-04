import { describe, expect, it } from 'vitest';

import type { PerformerId } from '@/domain/performer/performer-id';
import { createPerformerId } from '@/domain/performer/performer-id';
import { CompletionResult } from '@/domain/run/completion-result';
import { isOk } from '@/domain/shared/result';
import type { Duration } from '@/domain/time/duration';
import { createDuration } from '@/domain/time/duration';
import type { WallClockTime } from '@/domain/time/wall-clock-time';
import { createWallClockTime } from '@/domain/time/wall-clock-time';

const ANCHOR_ISO = '2026-06-21T11:00:00.000Z';
const COMPLETED_ISO = '2026-06-21T11:30:00.000Z';

// テスト前提崩れは即停止して原因を局所化する(集約跨ぎ VO の検証用に共通化)。
const performerId = (raw: string): PerformerId => {
  const r = createPerformerId(raw);
  if (!isOk(r)) throw new Error('テスト前提崩れ: PerformerId 生成失敗');
  return r.data;
};
const duration = (seconds: number): Duration => {
  const r = createDuration(seconds);
  if (!isOk(r)) throw new Error('テスト前提崩れ: Duration 生成失敗');
  return r.data;
};
const wallClock = (iso: string): WallClockTime => {
  const r = createWallClockTime(iso);
  if (!isOk(r)) throw new Error('テスト前提崩れ: WallClockTime 生成失敗');
  return r.data;
};

describe('CompletionResult', () => {
  describe('withoutAnchor', () => {
    it('hasAnchor=false の CompletionResult を生成し完了吸収値は全て未設定を返す', () => {
      const completion = CompletionResult.withoutAnchor();
      expect(completion.hasAnchor).toBe(false);
      expect(completion.actualStartTime).toBeUndefined();
      expect(completion.completedAt).toBeUndefined();
      expect(completion.finalElapsed).toBeUndefined();
      expect(completion.runnerResults).toBeUndefined();
    });
  });

  describe('withAnchor', () => {
    it('hasAnchor=true で actualStartTime/completedAt のみ設定し他は任意省略できる', () => {
      const completion = CompletionResult.withAnchor({
        actualStartTime: wallClock(ANCHOR_ISO),
        completedAt: wallClock(COMPLETED_ISO),
      });
      expect(completion.hasAnchor).toBe(true);
      expect(completion.actualStartTime).toBe(ANCHOR_ISO);
      expect(completion.completedAt).toBe(COMPLETED_ISO);
      expect(completion.finalElapsed).toBeUndefined();
      expect(completion.runnerResults).toBeUndefined();
    });

    it('hasAnchor=true で完了吸収値(finalElapsed/runnerResults)も保持できる', () => {
      const completion = CompletionResult.withAnchor({
        actualStartTime: wallClock(ANCHOR_ISO),
        completedAt: wallClock(COMPLETED_ISO),
        finalElapsed: duration(60),
        runnerResults: [
          { performerId: performerId('p-1'), finishTime: duration(30) },
        ],
      });
      expect(completion.hasAnchor).toBe(true);
      expect(completion.finalElapsed).toBe(60);
      expect(completion.runnerResults?.[0]?.performerId).toBe('p-1');
      expect(completion.runnerResults?.[0]?.finishTime).toBe(30);
    });
  });
});

describe('完了結果の所有', () => {
  it('入力の配列と結果要素および公開参照の変更から隔離する', () => {
    const runner = { performerId: performerId('p-1'), finishTime: duration(30) };
    const runners = [runner];
    const completion = CompletionResult.withAnchor({
      actualStartTime: wallClock(ANCHOR_ISO), completedAt: wallClock(COMPLETED_ISO), runnerResults: runners,
    });
    Reflect.set(runner, 'finishTime', duration(90));
    Reflect.set(runners, 0, { performerId: performerId('p-2'), finishTime: duration(60) });
    expect(completion.runnerResults).toEqual([{ performerId: 'p-1', finishTime: 30 }]);
    const results = completion.runnerResults;
    if (results?.[0] === undefined) throw new Error('走者結果がない');
    Reflect.set(results[0], 'finishTime', duration(120));
    Reflect.set(results, 0, runner);
    expect(completion.runnerResults).toEqual([{ performerId: 'p-1', finishTime: 30 }]);
  });
});
