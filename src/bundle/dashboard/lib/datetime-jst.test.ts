import { describe, expect, it } from 'vitest';

import {
  parseJstDateTimeToIso,
} from '@/bundle/dashboard/lib/datetime-jst';

describe('parseJstDateTimeToIso', () => {
  describe('正常系', () => {
    it('代表的な値を JST ISO 8601 (offset +09:00) に変換する', () => {
      const result = parseJstDateTimeToIso('2026-06-22 13:00:00');
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toBe('2026-06-22T13:00:00+09:00');
      }
    });

    it('日付 / 時刻の境界値 (00:00:00 / 23:59:59) を許容する', () => {
      const midnight = parseJstDateTimeToIso('2026-01-01 00:00:00');
      const endOfDay = parseJstDateTimeToIso('2026-12-31 23:59:59');
      expect(midnight.success).toBe(true);
      expect(endOfDay.success).toBe(true);
      if (midnight.success) {
        expect(midnight.data).toBe('2026-01-01T00:00:00+09:00');
      }
      if (endOfDay.success) {
        expect(endOfDay.data).toBe('2026-12-31T23:59:59+09:00');
      }
    });

    it('前後の空白を許容する (trim)', () => {
      const result = parseJstDateTimeToIso('  2026-06-22 13:00:00  ');
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toBe('2026-06-22T13:00:00+09:00');
      }
    });

    it('うるう年の 2/29 を許容する (2024 はうるう年)', () => {
      const result = parseJstDateTimeToIso('2024-02-29 10:30:00');
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toBe('2024-02-29T10:30:00+09:00');
      }
    });
  });

  describe('異常系: 形式不正', () => {
    it('空文字列は VALIDATION エラー', () => {
      const result = parseJstDateTimeToIso('');
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('VALIDATION');
        expect(result.error.message).toBe('日付形式が違います: yyyy-mm-dd hh:mm:ss の形で入力してください');
      }
    });

    it('T 区切り (ISO 8601 そのまま) は VALIDATION エラー', () => {
      // 配信者向けの簡素化が目的のため、生 ISO 8601 文字列は明示的に弾く。
      const result = parseJstDateTimeToIso('2026-06-22T13:00:00+09:00');
      expect(result.success).toBe(false);
    });

    it('秒が欠けている (yyyy-mm-dd hh:mm) は VALIDATION エラー', () => {
      const result = parseJstDateTimeToIso('2026-06-22 13:00');
      expect(result.success).toBe(false);
    });

    it('全角数字は VALIDATION エラー (半角のみ許容)', () => {
      const result = parseJstDateTimeToIso('２０２６-０６-２２ １３:００:００');
      expect(result.success).toBe(false);
    });

    it('英字混入は VALIDATION エラー', () => {
      const result = parseJstDateTimeToIso('2026-06-22 ab:00:00');
      expect(result.success).toBe(false);
    });
  });

  describe('異常系: 範囲外 / 暦上無効', () => {
    it('月が 13 は VALIDATION エラー', () => {
      const result = parseJstDateTimeToIso('2026-13-01 00:00:00');
      expect(result.success).toBe(false);
    });

    it('日が 32 は VALIDATION エラー', () => {
      const result = parseJstDateTimeToIso('2026-01-32 00:00:00');
      expect(result.success).toBe(false);
    });

    it('時が 24 は VALIDATION エラー', () => {
      const result = parseJstDateTimeToIso('2026-06-22 24:00:00');
      expect(result.success).toBe(false);
    });

    it('分が 60 は VALIDATION エラー', () => {
      const result = parseJstDateTimeToIso('2026-06-22 13:60:00');
      expect(result.success).toBe(false);
    });

    it('秒が 60 は VALIDATION エラー (うるう秒は扱わない)', () => {
      const result = parseJstDateTimeToIso('2026-06-22 13:00:60');
      expect(result.success).toBe(false);
    });

    it('暦上無効 (2026-02-31) は VALIDATION エラー', () => {
      const result = parseJstDateTimeToIso('2026-02-31 00:00:00');
      expect(result.success).toBe(false);
    });

    it('平年の 2/29 (2025) は VALIDATION エラー', () => {
      const result = parseJstDateTimeToIso('2025-02-29 00:00:00');
      expect(result.success).toBe(false);
    });
  });
});
