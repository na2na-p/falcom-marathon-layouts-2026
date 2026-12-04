import { describe, expect, it } from 'vitest';

import { performerAccountSlotStyle } from '@/bundle/graphics/lib/performer-account-slot';

describe('performerAccountSlotStyle', () => {
  it('visible=true なら opacity が 1、visible=false なら 0', () => {
    expect(performerAccountSlotStyle(true).opacity).toBe(1);
    expect(performerAccountSlotStyle(false).opacity).toBe(0);
  });

  it('双方の transition が opacity と 0.6s と ease-in-out を含む', () => {
    const transitionOf = (visible: boolean): string => {
      const { transition } = performerAccountSlotStyle(visible);
      if (typeof transition !== 'string') throw new Error('unreachable');
      return transition;
    };
    expect(transitionOf(true)).toContain('opacity');
    expect(transitionOf(true)).toContain('0.6s');
    expect(transitionOf(true)).toContain('ease-in-out');
    expect(transitionOf(false)).toContain('opacity');
    expect(transitionOf(false)).toContain('0.6s');
    expect(transitionOf(false)).toContain('ease-in-out');
  });

  it('双方が position:absolute と inset:0 を持つ(枠と同矩形でスロット内部の絶対座標を保つ)', () => {
    expect(performerAccountSlotStyle(true).position).toBe('absolute');
    expect(performerAccountSlotStyle(true).inset).toBe(0);
    expect(performerAccountSlotStyle(false).position).toBe('absolute');
    expect(performerAccountSlotStyle(false).inset).toBe(0);
  });
});
