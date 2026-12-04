import { describe, expect, it } from 'vitest';

import { runnerForfeitMessage } from '@/application/runner-timing-contract';
import { isOk } from '@/domain/shared/result';

describe('リタイア入力契約', () => {
  it('空文字の reason を受理する', () => {
    const result = runnerForfeitMessage.parse({
      gameId: 'g-1',
      performerId: 'p-1',
      reason: '',
    });
    expect(isOk(result)).toBe(true);
    if (isOk(result)) expect(result.data.reason).toBe('');
  });
});
