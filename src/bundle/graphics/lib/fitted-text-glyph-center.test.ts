import { describe, expect, it } from 'vitest';

import {
  fittedTextCapitalCenterY,
  fittedTextGlyphCenterOffsetY,
  fittedTextLowercaseCenterY,
} from '@/bundle/graphics/lib/fitted-text-glyph-center';

describe('fittedTextGlyphCenterOffsetY', () => {
  it.each([
    [40, 40, 30, 0],
    [40, 30, 30, 7.5],
    [40, 20, 30, 15],
    [80, 20, 60, 45],
  ])('上限 %s・縮小後 %s・中心 %s では下方向の補正が %s になる', (
    maxFontSize,
    fittedFontSize,
    centerAtMaxSize,
    expected,
  ) => {
    const offset = fittedTextGlyphCenterOffsetY({ maxFontSize, fittedFontSize, centerAtMaxSize });

    expect(offset).toBe(expected);
    expect(centerAtMaxSize * fittedFontSize / maxFontSize + offset).toBe(centerAtMaxSize);
  });

  it('縮小が進むほど下方向の補正が単調に増える', () => {
    const offsets = [40, 32, 24, 16].map((fittedFontSize) =>
      fittedTextGlyphCenterOffsetY({ maxFontSize: 40, fittedFontSize, centerAtMaxSize: 30 }),
    );

    offsets.slice(1).forEach((offset, index) => {
      expect(offset).toBeGreaterThan(offsets[index] ?? Infinity);
    });
  });
});

describe('fittedTextLowercaseCenterY', () => {
  it.each([0.5, 2, 3])('フォントと行高を %s 倍すると字形中心も同じ比率で変わる', (ratio) => {
    const input = { fontSize: 32, lineHeight: 48 };
    expect(fittedTextLowercaseCenterY({
      fontSize: input.fontSize * ratio,
      lineHeight: input.lineHeight * ratio,
    })).toBeCloseTo(fittedTextLowercaseCenterY(input) * ratio);
    expect((fittedTextLowercaseCenterY(input) - input.lineHeight / 2) / input.fontSize)
      .toBeCloseTo(0.0645, 4);
  });

  it('lineHeight 省略時は FittedBroadcastText と同じく fontSize × 既定比率を基準にする', () => {
    const fontSize = 41.3329;
    expect(
      fittedTextLowercaseCenterY({ fontSize, lineHeight: undefined }),
    ).toBe(
      fittedTextLowercaseCenterY({ fontSize, lineHeight: fontSize * 1.25 }),
    );
  });

  it('fontSize 0 では行ボックスの幾何中心(lineHeight / 2)に一致する', () => {
    const lineHeight = 58;
    expect(fittedTextLowercaseCenterY({ fontSize: 0, lineHeight })).toBe(lineHeight / 2);
  });
});

describe('fittedTextCapitalCenterY', () => {
  it.each([0.5, 2, 3])('フォントと行高を %s 倍すると字形中心も同じ比率で変わる', (ratio) => {
    const input = { fontSize: 32, lineHeight: 48 };
    expect(fittedTextCapitalCenterY({
      fontSize: input.fontSize * ratio,
      lineHeight: input.lineHeight * ratio,
    })).toBeCloseTo(fittedTextCapitalCenterY(input) * ratio);
    expect((fittedTextCapitalCenterY(input) - input.lineHeight / 2) / input.fontSize)
      .toBeCloseTo(-0.0305, 4);
  });

  it('同じ入力なら大文字の見た目中心は小文字の見た目中心より上(値が小さい)になる', () => {
    // cap-height は x-height より大きいため、その半分を引く大文字中心の方が上にずれる。
    const input = { fontSize: 66.6656, lineHeight: 93 };
    expect(fittedTextCapitalCenterY(input)).toBeLessThan(
      fittedTextLowercaseCenterY(input),
    );
  });

  it('lineHeight 省略時は FittedBroadcastText と同じく fontSize × 既定比率を基準にする', () => {
    const fontSize = 66.6656;
    expect(
      fittedTextCapitalCenterY({ fontSize, lineHeight: undefined }),
    ).toBe(
      fittedTextCapitalCenterY({ fontSize, lineHeight: fontSize * 1.25 }),
    );
  });

  it('fontSize 0 では行ボックスの幾何中心(lineHeight / 2)に一致する', () => {
    const lineHeight = 93;
    expect(fittedTextCapitalCenterY({ fontSize: 0, lineHeight })).toBe(lineHeight / 2);
  });
});
