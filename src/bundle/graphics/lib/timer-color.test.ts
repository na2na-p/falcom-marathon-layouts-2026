import { describe, expect, it } from 'vitest';

import { resolveTimerColor } from '@/bundle/graphics/lib/timer-color';

describe('resolveTimerColor', () => {
  it.each([
    ['notStarted', '#6b7280'],
    ['running', '#1a1a1a'],
    ['paused', '#b45309'],
    ['finished', '#15803d'],
    ['forfeit', '#b91c1c'],
  ] as const)('%s の状態色は %s である', (status, color) => {
    expect(resolveTimerColor(status)).toBe(color);
  });

  it('undefined (Replicant declared 前) は notStarted に倒す', () => {
    expect(resolveTimerColor(undefined)).toBe('#6b7280');
  });
});
