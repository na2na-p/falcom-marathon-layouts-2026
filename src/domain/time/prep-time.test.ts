import { describe, expect, it } from 'vitest';

import { isErr, isOk } from '@/domain/shared/result';
import { createPrepTime } from '@/domain/time/prep-time';

describe('PrepTime', () => {
  describe('createPrepTime(符号付き)', () => {
    it('0 秒から PrepTime を生成できる(境界値)', () => {
      const result = createPrepTime(0);
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(result.data).toBe(0);
    });

    it('正の整数秒から PrepTime を生成できる', () => {
      const result = createPrepTime(541);
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(result.data).toBe(541);
    });

    it('負の整数秒(前倒し等)から PrepTime を生成できる', () => {
      const result = createPrepTime(-(26 * 60 + 21));
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(result.data).toBe(-(26 * 60 + 21));
    });

    it('秒未満(小数)は保持しないため VALIDATION エラーを返す', () => {
      const result = createPrepTime(1.5);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('負の小数も整数秒でないため VALIDATION エラーを返す', () => {
      const result = createPrepTime(-1.5);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });
});
