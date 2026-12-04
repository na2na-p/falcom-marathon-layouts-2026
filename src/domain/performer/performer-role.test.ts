import { describe, expect, it } from 'vitest';

import { createPerformerRole } from '@/domain/performer/performer-role';
import { isErr, isOk } from '@/domain/shared/result';

describe('PerformerRole', () => {
  describe('createPerformerRole', () => {
    it('runner を生成できる', () => {
      const result = createPerformerRole('runner');
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(result.data).toBe('runner');
    });

    it('commentator を生成できる', () => {
      const result = createPerformerRole('commentator');
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(result.data).toBe('commentator');
    });

    it('列挙外の値は VALIDATION エラーを返す', () => {
      const result = createPerformerRole('spectator');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('空文字は VALIDATION エラーを返す', () => {
      const result = createPerformerRole('');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });
});
