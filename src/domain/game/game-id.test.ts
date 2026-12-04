import { describe, expect, it } from 'vitest';

import { createGameId } from '@/domain/game/game-id';
import { isErr, isOk } from '@/domain/shared/result';

describe('GameId', () => {
  describe('createGameId', () => {
    it('非空の文字列から GameId を生成できる', () => {
      const result = createGameId('game-001');
      expect(isOk(result)).toBe(true);
      if (isOk(result)) expect(result.data).toBe('game-001');
    });

    it('空文字の場合は VALIDATION エラーを返す', () => {
      const result = createGameId('');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });
});
