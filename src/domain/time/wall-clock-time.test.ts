import { describe, expect, it } from 'vitest';

import { isErr, isOk } from '@/domain/shared/result';
import {
  createWallClockTime,
  isNotFutureOf,
  toEpochMs,
  type WallClockTime,
} from '@/domain/time/wall-clock-time';

// テスト前提として検証済みの WallClockTime を取り出すヘルパ(失敗時は即例外で気づける)。
const at = (iso: string): WallClockTime => {
  const result = createWallClockTime(iso);
  if (!isOk(result)) throw new Error(`テスト前提の時刻生成に失敗: ${iso}`);
  return result.data;
};

describe('WallClockTime', () => {
  describe('createWallClockTime', () => {
    it('UTC(Z)の ISO 8601 文字列から生成できる', () => {
      const result = createWallClockTime('2026-06-21T10:00:00Z');
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(result.data).toBe('2026-06-21T10:00:00Z');
    });

    it('タイムゾーンオフセット付きの ISO 8601 文字列から生成できる', () => {
      const result = createWallClockTime('2026-06-21T19:00:00+09:00');
      expect(isOk(result)).toBe(true);
    });

    it('タイムゾーンの無い文字列は解釈不能として VALIDATION エラーを返す', () => {
      const result = createWallClockTime('2026-06-21T10:00:00');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('ISO 8601 として解釈できない文字列は VALIDATION エラーを返す', () => {
      const result = createWallClockTime('not-a-time');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });

  describe('isNotFutureOf', () => {
    it('基準より過去の時刻は未来でない(true)', () => {
      expect(
        isNotFutureOf(at('2026-06-21T10:00:00Z'), at('2026-06-21T10:00:01Z')),
      ).toBe(true);
    });

    it('基準と同一インスタントは未来でない(true・境界値)', () => {
      expect(
        isNotFutureOf(at('2026-06-21T10:00:00Z'), at('2026-06-21T10:00:00Z')),
      ).toBe(true);
    });

    it('基準より未来の時刻は未来である(false・境界値)', () => {
      expect(
        isNotFutureOf(at('2026-06-21T10:00:02Z'), at('2026-06-21T10:00:01Z')),
      ).toBe(false);
    });

    it('表記が異なっても同一インスタントなら未来でない(true)', () => {
      // 19:00+09:00 と 10:00Z は同一インスタント(オフセットを正しく解釈できることの確認)。
      expect(
        isNotFutureOf(at('2026-06-21T19:00:00+09:00'), at('2026-06-21T10:00:00Z')),
      ).toBe(true);
    });
  });

  describe('toEpochMs', () => {
    it('UTC(Z)の ISO 8601 文字列を epoch ms に変換する', () => {
      expect(toEpochMs('1970-01-01T00:00:00.000Z')).toBe(0);
      expect(toEpochMs('2026-06-21T10:00:00Z')).toBe(
        Date.UTC(2026, 5, 21, 10, 0, 0),
      );
    });

    it('タイムゾーンオフセットを解釈し同一インスタントは同じ epoch ms になる', () => {
      // 19:00+09:00 と 10:00Z は同一インスタント。
      expect(toEpochMs('2026-06-21T19:00:00+09:00')).toBe(
        toEpochMs('2026-06-21T10:00:00Z'),
      );
    });

    it('解釈不能な文字列は NaN を返す(検証・防御を足さず Date と同型に伝播する)', () => {
      expect(Number.isNaN(toEpochMs('not-a-time'))).toBe(true);
    });

    it('空文字列は NaN を返す', () => {
      expect(Number.isNaN(toEpochMs(''))).toBe(true);
    });
  });
});
