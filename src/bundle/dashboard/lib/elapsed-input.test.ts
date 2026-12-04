import { describe, expect, it } from 'vitest';

import { formatElapsedInput, parseElapsedInput } from '@/bundle/dashboard/lib/elapsed-input';

describe('経過時間入力', () => {
  it.each([
    ['0:00:00', 0],
    ['1:02:03', 3723],
    ['12:34:56', 45296],
  ])('%s を秒へ変換する', (input, seconds) => {
    expect(parseElapsedInput(input)).toBe(seconds);
  });

  it.each(['1:60:00', '-1:00:00', '12abc', '1:2:03', '1:02:3', '9007199254740992:00:00', ''])('%s は拒否する', (input) => {
    expect(parseElapsedInput(input)).toBeUndefined();
  });

  it('秒を時分秒へ整形する', () => {
    expect(formatElapsedInput(0)).toBe('0:00:00');
    expect(formatElapsedInput(3723)).toBe('1:02:03');
  });
});
