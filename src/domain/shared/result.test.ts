import { describe, expect, it } from 'vitest';

import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, isOk, ok } from '@/domain/shared/result';

const okResult: Result<number, AppError> = ok(42);
const errResult: Result<number, AppError> = err(appError('VALIDATION', 'だめ'));

describe('Result', () => {
  describe('ok / err', () => {
    it('ok は success:true と data を持つ', () => {
      expect(okResult.success).toBe(true);
      expect(okResult.data).toBe(42);
    });

    it('err は success:false と error を持つ', () => {
      expect(errResult.success).toBe(false);
      expect(errResult.error.code).toBe('VALIDATION');
    });
  });

  describe('isOk / isErr', () => {
    it('isOk は ok を true・err を false と判定し data を絞り込む', () => {
      expect(isOk(okResult)).toBe(true);
      expect(isOk(errResult)).toBe(false);
      if (isOk(okResult)) expect(okResult.data).toBe(42);
    });

    it('isErr は err を true・ok を false と判定し error を絞り込む', () => {
      expect(isErr(errResult)).toBe(true);
      expect(isErr(okResult)).toBe(false);
      if (isErr(errResult)) expect(errResult.error.code).toBe('VALIDATION');
    });
  });
});
