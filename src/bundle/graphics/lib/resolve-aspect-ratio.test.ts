import { describe, expect, it } from 'vitest';

import { resolveAspectRatio } from '@/bundle/graphics/lib/resolve-aspect-ratio';

describe('resolveAspectRatio', () => {
  it('?aspect= の手動 override があれば catalog.aspectRatio より優先する', () => {
    expect(
      resolveAspectRatio({ override: '4:3', catalogAspectRatio: '16:9' }),
    ).toBe('4:3');
    expect(
      resolveAspectRatio({ override: '16:9', catalogAspectRatio: '4:3' }),
    ).toBe('16:9');
  });

  it('override が無ければ現在ゲームの catalog.aspectRatio を自動適用する', () => {
    expect(
      resolveAspectRatio({ override: undefined, catalogAspectRatio: '4:3' }),
    ).toBe('4:3');
    expect(
      resolveAspectRatio({ override: undefined, catalogAspectRatio: '16:9' }),
    ).toBe('16:9');
  });

  it('override も catalog.aspectRatio も無ければ既定 "16:9" に倒す', () => {
    expect(
      resolveAspectRatio({ override: undefined, catalogAspectRatio: undefined }),
    ).toBe('16:9');
  });

  it('catalog.aspectRatio の21:9は専用画面向けに保持する', () => {
    expect(
      resolveAspectRatio({ override: undefined, catalogAspectRatio: '21:9' }),
    ).toBe('21:9');
  });

  it('catalog.aspectRatio の8:5は単走向けに保持する', () => {
    expect(
      resolveAspectRatio({ override: undefined, catalogAspectRatio: '8:5' }),
    ).toBe('8:5');
  });
});
