import { describe, expect, it } from 'vitest';

import { isErr, isOk } from '@/domain/shared/result';
import {
  createCorrectionOffset,
  zeroCorrectionOffset,
} from '@/domain/time/correction-offset';

describe('CorrectionOffset', () => {
  describe('createCorrectionOffset(符号付き整数秒)', () => {
    it('0 秒から CorrectionOffset を生成できる(境界値)', () => {
      const result = createCorrectionOffset(0);
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(result.data).toBe(0);
    });

    it('正の整数秒から CorrectionOffset を生成できる', () => {
      const result = createCorrectionOffset(15);
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(result.data).toBe(15);
    });

    it('負の整数秒から CorrectionOffset を生成できる(手前補正)', () => {
      const result = createCorrectionOffset(-7);
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(result.data).toBe(-7);
    });

    it('秒未満(小数)は保持しないため VALIDATION エラーを返す', () => {
      const result = createCorrectionOffset(1.5);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('負の小数も整数秒でないため VALIDATION エラーを返す', () => {
      const result = createCorrectionOffset(-2.25);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('NaN は数値検証で VALIDATION エラーを返す', () => {
      const result = createCorrectionOffset(Number.NaN);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });

  describe('zeroCorrectionOffset', () => {
    it('値 0 のブランド付き CorrectionOffset を返す', () => {
      expect(zeroCorrectionOffset()).toBe(0);
    });
  });
});
