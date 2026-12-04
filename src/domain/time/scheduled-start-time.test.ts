import { describe, expect, it } from 'vitest';

import { isErr, isOk } from '@/domain/shared/result';
import { createScheduledStartTime } from '@/domain/time/scheduled-start-time';

describe('ScheduledStartTime', () => {
  describe('createScheduledStartTime', () => {
    it('タイムゾーン付きの ISO 8601 文字列から生成できる', () => {
      const result = createScheduledStartTime('2026-06-21T12:00:00+09:00');
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(result.data).toBe('2026-06-21T12:00:00+09:00');
    });

    it('タイムゾーンの無い文字列は VALIDATION エラーを返す', () => {
      const result = createScheduledStartTime('2026-06-21T12:00:00');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('ISO 8601 として解釈できない文字列は VALIDATION エラーを返す', () => {
      const result = createScheduledStartTime('2026/06/21 12:00');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });
});
