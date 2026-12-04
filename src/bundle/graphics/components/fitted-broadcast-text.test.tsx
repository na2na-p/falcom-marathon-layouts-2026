import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FittedBroadcastText } from '@/bundle/graphics/components/fitted-broadcast-text';
import { BROADCAST_TEXT_FIT_TEXT_RISE_RATIO } from '@/bundle/graphics/lib/broadcast-text-fitting-policy';
import { fittedTextCapitalCenterY, fittedTextLowercaseCenterY } from '@/bundle/graphics/lib/fitted-text-glyph-center';

// Vitest の globals が無効で自動 cleanup が走らないため、明示的に DOM を解放する。
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('FittedBroadcastText', () => {
  it.each(['capital', 'lowercase', false] as const)(
    '補正指定 %s は上限サイズでは描画を変えず、縮小時だけ指定した字形中心を保持する',
    async (preserveGlyphCenter) => {
      const maxFontSizePx = 40;
      const lineHeight = 56;
      const nativeGetComputedStyle = window.getComputedStyle.bind(window);
      vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
        const style = nativeGetComputedStyle(element);
        return new Proxy(style, {
          get: (target, property): unknown => property === 'width' && element.getAttribute('aria-hidden') !== null
            ? `${Number.parseFloat(style.fontSize) * 10}px`
            : Reflect.get(target, property),
        });
      });
      const text = (width: number, enabled: typeof preserveGlyphCenter): ReactElement => (
        <FittedBroadcastText
          data-testid="fitted-text"
          text="dummyid_123456"
          maxFontSizePx={maxFontSizePx}
          minFontSizePx={20}
          lineHeight={lineHeight}
          preserveGlyphCenter={enabled}
          style={{ width, height: 100 }}
        />
      );
      const { rerender } = render(text(1000, false));
      const outer = screen.getByTestId('fitted-text');
      const inner = outer.firstElementChild;
      if (!(inner instanceof HTMLElement)) throw new Error('行ボックスがありません');
      const originalStyle = [outer.style.cssText, inner.style.cssText];

      rerender(text(1000, preserveGlyphCenter));
      expect([outer.style.cssText, inner.style.cssText]).toEqual(originalStyle);
      rerender(text(200, preserveGlyphCenter));
      await waitFor(() => { expect(Number.parseFloat(outer.style.fontSize)).toBeLessThan(maxFontSizePx); });

      const fittedFontSize = Number.parseFloat(outer.style.fontSize);
      const centerFor = preserveGlyphCenter === 'capital' ? fittedTextCapitalCenterY : fittedTextLowercaseCenterY;
      const centerAtMaxSize = centerFor({ fontSize: maxFontSizePx, lineHeight });
      const scaledCenter = centerFor({
        fontSize: fittedFontSize,
        lineHeight: lineHeight * fittedFontSize / maxFontSizePx,
      });
      const translation = Number.parseFloat(inner.style.transform.slice('translateY('.length));
      const renderedCenter = scaledCenter + fittedFontSize * BROADCAST_TEXT_FIT_TEXT_RISE_RATIO + translation;
      expect(renderedCenter).toBeCloseTo(preserveGlyphCenter === false
        ? centerAtMaxSize * fittedFontSize / maxFontSizePx
        : centerAtMaxSize);
    },
  );

  it('タイトル文字列を描画し、指定した data-testid を表示要素に付ける', () => {
    render(
      <FittedBroadcastText
        data-testid="fitted-text"
        text="英雄伝説 界の軌跡 -Farewell, O Zemuria-"
        maxFontSizePx={56}
      />,
    );
    expect(screen.getByTestId('fitted-text').textContent).toBe(
      '英雄伝説 界の軌跡 -Farewell, O Zemuria-',
    );
  });

  it('表示要素は改行せず中央揃えで、収まらない分は ellipsis で切る', () => {
    render(
      <FittedBroadcastText
        data-testid="fitted-text"
        text="長いゲームタイトル"
        maxFontSizePx={56}
      />,
    );
    const text = screen.getByTestId('fitted-text');
    expect(text.style.whiteSpace).toBe('nowrap');
    expect(text.style.textAlign).toBe('center');
    expect(text.style.overflowX).toBe('clip');
    expect(text.style.overflowY).toBe('visible');
    expect(text.style.textOverflow).toBe('ellipsis');
    const lineBox = text.firstElementChild;
    expect(lineBox).toBeInstanceOf(HTMLElement);
    expect(lineBox instanceof HTMLElement ? lineBox.style.overflowX : undefined).toBe('clip');
    expect(lineBox instanceof HTMLElement ? lineBox.style.overflowY : undefined).toBe('visible');
    expect(lineBox instanceof HTMLElement ? lineBox.style.textOverflow : undefined).toBe('ellipsis');
  });

  it('行数の変更に応じて両方の枠のクリップを切り替える', () => {
    const { rerender } = render(
      <FittedBroadcastText data-testid="fitted-text" text="Dummy" maxFontSizePx={40} />,
    );
    const text = screen.getByTestId('fitted-text');
    const lineBox = text.firstElementChild;
    expect(lineBox).toBeInstanceOf(HTMLElement);
    if (!(lineBox instanceof HTMLElement)) throw new Error('行ボックスがありません');

    const expectOverflow = (x: string, y: string): void => {
      [text, lineBox].forEach((box) => {
        expect(box.style.overflowX).toBe(x);
        expect(box.style.overflowY).toBe(y);
        expect(box.style.textOverflow).toBe('ellipsis');
      });
    };
    expectOverflow('clip', 'visible');
    rerender(
      <FittedBroadcastText data-testid="fitted-text" text="Dummy" maxFontSizePx={40} maxLines={2} />,
    );
    expectOverflow('hidden', 'hidden');
    rerender(
      <FittedBroadcastText data-testid="fitted-text" text="Dummy" maxFontSizePx={40} />,
    );
    expectOverflow('clip', 'visible');
  });

  it('計測用ゴーストは指定上限サイズと表示と同一テキストを不可視で組版する', () => {
    const maxFontSize = 40;
    render(
      <FittedBroadcastText
        data-testid="fitted-text"
        text="長いゲームタイトル"
        maxFontSizePx={maxFontSize}
      />,
    );
    const measurer = screen.getByTestId('fitted-text-measure');
    expect(measurer.textContent).toBe('長いゲームタイトル');
    expect(Number.parseFloat(measurer.style.fontSize)).toBe(maxFontSize);
    expect(measurer.style.whiteSpace).toBe('nowrap');
    expect(measurer.style.visibility).toBe('hidden');
    expect(measurer.style.position).toBe('absolute');
  });

  it('ゴーストと表示要素は同じ字送り条件(太さ / 字間)で描画する', () => {
    render(
      <FittedBroadcastText
        data-testid="fitted-text"
        text="長いゲームタイトル"
        maxFontSizePx={56}
      />,
    );
    const text = screen.getByTestId('fitted-text');
    const measurer = screen.getByTestId('fitted-text-measure');
    expect(measurer.style.fontWeight).toBe(text.style.fontWeight);
    expect(measurer.style.letterSpacing).toBe(text.style.letterSpacing);
  });

  it('呼出側 style の文字色と下余白と区切り線を表示要素に反映する', () => {
    const decoration = { color: 'red', paddingBottom: '0.5rem', borderBottom: 'solid red' };
    render(
      <FittedBroadcastText
        data-testid="fitted-text"
        text="長いゲームタイトル"
        maxFontSizePx={56}
        style={decoration}
      />,
    );
    const text = screen.getByTestId('fitted-text');
    expect(text.style.color).toBe(decoration.color);
    expect(text.style.paddingBottom).toBe(decoration.paddingBottom);
    expect(text.style.borderBottomStyle).toBe('solid');
    expect(text.style.borderBottomColor).toBe(decoration.color);
  });

  it('縦中央オプションは全幅のline-boxを中央に置き、通常文字の上寄せ補正を外す', () => {
    render(
      <FittedBroadcastText
        data-testid="fitted-text"
        text="2026/11/14 12:34"
        maxFontSizePx={25.3333}
        lineHeight={35}
        verticallyCentered
      />,
    );
    const text = screen.getByTestId('fitted-text');
    const lineBox = text.firstElementChild;

    expect(text.style.display).toBe('flex');
    expect(text.style.alignItems).toBe('center');
    expect(lineBox).toBeInstanceOf(HTMLElement);
    expect(lineBox instanceof HTMLElement ? lineBox.style.width : undefined).toBe(
      '100%',
    );
    expect(
      lineBox instanceof HTMLElement ? lineBox.style.transform : undefined,
    ).toBe('');
  });
});
