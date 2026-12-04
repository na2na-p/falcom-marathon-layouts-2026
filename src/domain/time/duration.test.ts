import { describe, expect, it } from 'vitest';

import { isErr, isOk } from '@/domain/shared/result';
import {
  createDuration,
  createPositiveDuration,
  zeroDuration,
} from '@/domain/time/duration';

describe('Duration', () => {
  describe('createDuration(非負)', () => {
    it('0 秒から Duration を生成できる(境界値)', () => {
      const result = createDuration(0);
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(result.data).toBe(0);
    });

    it('正の整数秒から Duration を生成できる', () => {
      const result = createDuration(90);
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(result.data).toBe(90);
    });

    it('負の秒数の場合は VALIDATION エラーを返す(境界値)', () => {
      const result = createDuration(-1);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('秒未満(小数)は保持しないため VALIDATION エラーを返す', () => {
      const result = createDuration(1.5);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });

  describe('createPositiveDuration(正)', () => {
    it('正の整数秒から Duration を生成できる', () => {
      const result = createPositiveDuration(1);
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(result.data).toBe(1);
    });

    it('0 秒は許容しないため VALIDATION エラーを返す(境界値)', () => {
      const result = createPositiveDuration(0);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('負の秒数の場合は VALIDATION エラーを返す(境界値)', () => {
      const result = createPositiveDuration(-1);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('秒未満(小数)は保持しないため VALIDATION エラーを返す', () => {
      const result = createPositiveDuration(2.5);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });

  describe('zeroDuration', () => {
    it('0 秒の Duration を Result を剥がした直値で返す', () => {
      expect(zeroDuration()).toBe(0);
    });
  });
});
