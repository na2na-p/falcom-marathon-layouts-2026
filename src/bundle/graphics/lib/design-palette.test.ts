import { describe, expect, it } from 'vitest';

import { DESIGN_PALETTE } from '@/bundle/graphics/lib/design-palette';

describe('DESIGN_PALETTE', () => {
  it('運営指定のカラーコードを持つ', () => {
    expect(DESIGN_PALETTE).toEqual({
      orange: '#ff914d',
      black: '#000000',
      cardCyan: '#73cdd1',
    });
  });

  it('全色が # と 16 進 6 桁の小文字で書かれている', () => {
    for (const color of Object.values(DESIGN_PALETTE)) {
      expect(color).toMatch(/^#[0-9a-f]{6}$/u);
    }
  });
});
