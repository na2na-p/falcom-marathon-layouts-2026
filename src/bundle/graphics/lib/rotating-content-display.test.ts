import { describe, expect, it } from 'vitest';

import { computeRotationIndex } from '@/bundle/graphics/lib/rotating-content-display';

describe('computeRotationIndex', () => {
  it('items が 0 件のとき 0 を返す', () => {
    expect(computeRotationIndex(new Date(10_000), 5, 0)).toBe(0);
  });

  it('intervalSeconds が undefined のとき 0 を返す', () => {
    expect(computeRotationIndex(new Date(10_000), undefined, 3)).toBe(0);
  });

  it('intervalSeconds が 0 以下のとき 0 を返す', () => {
    expect(computeRotationIndex(new Date(10_000), 0, 3)).toBe(0);
    expect(computeRotationIndex(new Date(10_000), -5, 3)).toBe(0);
  });

  it('now と intervalSeconds から床除算した index を剰余で返す', () => {
    expect(computeRotationIndex(new Date(10_000), 5, 3)).toBe(2);
    expect(computeRotationIndex(new Date(35_000), 10, 3)).toBe(0);
  });

  it('エポック以前(負の getTime)でも非負の index を返す', () => {
    expect(computeRotationIndex(new Date(-5000), 10, 3)).toBe(2);
  });
});

