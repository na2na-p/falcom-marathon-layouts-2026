import { describe, expect, it } from 'vitest';

import { createPerformerId } from '@/domain/performer/performer-id';
import { isErr, isOk } from '@/domain/shared/result';

describe('PerformerId', () => {
  describe('createPerformerId', () => {
    it('非空の文字列から PerformerId を生成できる', () => {
      const result = createPerformerId('performer-001');
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(result.data).toBe('performer-001');
    });

    it('空文字の場合は VALIDATION エラーを返す', () => {
      const result = createPerformerId('');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });
});
