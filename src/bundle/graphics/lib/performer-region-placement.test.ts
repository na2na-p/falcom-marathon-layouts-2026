import { describe, expect, it } from 'vitest';

import { placePerformerWithinRegion } from '@/bundle/graphics/lib/performer-region-placement';

const expectFitsRegion = (params: {
  readonly region: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly itemWidth: number;
  readonly itemHeight: number;
  readonly gap: number;
  readonly count: number;
  readonly columns: number;
}): void => {
  const positions = Array.from({ length: params.count }, (_, index) =>
    placePerformerWithinRegion({ ...params, index }),
  );

  expect(positions.every(({ scale }) => Number.isFinite(scale) && scale > 0)).toBe(
    true,
  );
  expect(
    positions.every(
      ({ x, y, width, height }) =>
        Number.isFinite(x) &&
        Number.isFinite(y) &&
        width > 0 &&
        height > 0 &&
        x >= params.region.x &&
        y >= params.region.y &&
        x + width <= params.region.x + params.region.width + Number.EPSILON * 16 &&
        y + height <= params.region.y + params.region.height + Number.EPSILON * 16,
    ),
  ).toBe(true);
};

describe('placePerformerWithinRegion', () => {
  it.each([
    ['4:3', 1348, 670, 170],
    ['16:9', 1896, 944, 239],
  ])(
    '%s の1行で固定gap合計が領域幅を超える件数も正のscaleで全件を収める',
    (_aspectRatio, regionWidth, itemWidth, count) => {
      expectFitsRegion({
        region: { x: 44, y: 680, width: regionWidth, height: 69 },
        itemWidth,
        itemHeight: 69,
        gap: 8,
        count,
        columns: count,
      });
    },
  );

  it.each([
    ['4:3', 1832, 763, 912, 684, 60_000],
    ['16:9', 1896, 610, 944, 531, 100_000],
  ])(
    '%s の巨大gridでもカードとgapをまとめて縮小し全件を領域内へ置く',
    (_aspectRatio, regionWidth, regionHeight, itemWidth, captureHeight, count) => {
      expectFitsRegion({
        region: { x: 12, y: 12, width: regionWidth, height: regionHeight },
        itemWidth,
        itemHeight: captureHeight + 10 + 69,
        gap: 8,
        count,
        columns: Math.ceil(Math.sqrt(count)),
      });
    },
  );

  it('縮小不要な2件では等倍で元の寸法と右上の配置を保つ', () => {
    const region = { x: 12, y: 60, width: 1896, height: 610 };
    const item = { itemWidth: 944, itemHeight: 610 };
    expect(placePerformerWithinRegion({ region, ...item, gap: 8, count: 2, columns: 2, index: 1 }))
      .toStrictEqual({
        x: region.x + region.width - item.itemWidth,
        y: region.y,
        width: item.itemWidth,
        height: item.itemHeight,
        scale: 1,
      });
  });
});
