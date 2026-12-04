import { describe, expect, it } from 'vitest';

import { createAspectRatio } from '@/domain/game/aspect-ratio';
import { isErr, isOk } from '@/domain/shared/result';

describe('AspectRatio', () => {
  describe('createAspectRatio', () => {
    it('"16:9" は妥当な AspectRatio として復元できる', () => {
      const result = createAspectRatio('16:9');
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data).toBe('16:9');
    });

    it('"4:3" は妥当な AspectRatio として復元できる', () => {
      const result = createAspectRatio('4:3');
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data).toBe('4:3');
    });

    it('"21:9" は妥当な AspectRatio として復元できる', () => {
      const result = createAspectRatio('21:9');
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data).toBe('21:9');
    });

    it('"8:5" は妥当な AspectRatio として復元できる', () => {
      const result = createAspectRatio('8:5');
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data).toBe('8:5');
    });

    it('列挙外の文字列(例: "3:2")は VALIDATION エラーを返す', () => {
      const result = createAspectRatio('3:2');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('空文字列も列挙外として VALIDATION エラーを返す', () => {
      const result = createAspectRatio('');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });
});
