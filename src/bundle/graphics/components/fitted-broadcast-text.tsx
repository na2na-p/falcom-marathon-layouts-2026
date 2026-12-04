import type { CSSProperties, ReactElement } from 'react';
import { useEffect, useState } from 'react';

import {
  BROADCAST_TEXT_FIT_DEFAULT_LINE_HEIGHT_RATIO,
  BROADCAST_TEXT_FIT_MIN_FONT_SIZE_PX,
  BROADCAST_TEXT_FIT_STEP_PX,
  BROADCAST_TEXT_FIT_TEXT_RISE_RATIO,
} from '@/bundle/graphics/lib/broadcast-text-fitting-policy';
import { DESIGN_PALETTE } from '@/bundle/graphics/lib/design-palette';
import {
  fittedTextCapitalCenterY,
  fittedTextGlyphCenterOffsetY,
  fittedTextLowercaseCenterY,
} from '@/bundle/graphics/lib/fitted-text-glyph-center';

export type FittedBroadcastTextProps = {
  readonly text: string;
  readonly maxFontSizePx: number;
  readonly minFontSizePx?: number;
  readonly maxLines?: number;
  readonly lineHeight?: number;
  readonly fontWeight?: number;
  readonly letterSpacing?: string | number;
  readonly align?: 'left' | 'center' | 'right';
  readonly verticallyCentered?: boolean;
  readonly preserveGlyphCenter?: false | 'capital' | 'lowercase';
  readonly style?: CSSProperties;
  readonly 'data-testid': string;
};

const canUseDocumentFonts = (): boolean =>
  typeof document !== 'undefined';

const CSS_LAYOUT_EPSILON_PX = 1 / 64;

export const FittedBroadcastText = ({
  text,
  maxFontSizePx,
  minFontSizePx = BROADCAST_TEXT_FIT_MIN_FONT_SIZE_PX,
  maxLines = 1,
  lineHeight,
  fontWeight = 700,
  letterSpacing = 0,
  align = 'center',
  verticallyCentered = false,
  preserveGlyphCenter = false,
  style,
  'data-testid': testId,
}: FittedBroadcastTextProps): ReactElement => {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [measurer, setMeasurer] = useState<HTMLDivElement | null>(null);
  const [fontSizePx, setFontSizePx] = useState(maxFontSizePx);
  const [candidateIndex, setCandidateIndex] = useState(0);
  const [measurementRevision, setMeasurementRevision] = useState(0);
  const resolvedLineHeight =
    lineHeight ?? maxFontSizePx * BROADCAST_TEXT_FIT_DEFAULT_LINE_HEIGHT_RATIO;
  const candidateSizes = [
    ...Array.from(
      {
        length:
          Math.floor((maxFontSizePx - minFontSizePx) / BROADCAST_TEXT_FIT_STEP_PX) +
          1,
      },
      (_, index) => maxFontSizePx - index * BROADCAST_TEXT_FIT_STEP_PX,
    ),
    minFontSizePx,
  ].filter((size, index, sizes) => sizes.indexOf(size) === index);
  const candidateFontSize = candidateSizes[candidateIndex] ?? minFontSizePx;
  const candidateLineHeight =
    (resolvedLineHeight * candidateFontSize) / maxFontSizePx;
  const oneLine = maxLines === 1;
  const containerWidth =
    container === null ? 0 : Number.parseFloat(getComputedStyle(container).width);

  useEffect(() => {
    if (container === null || measurer === null) return;

    const frame = requestAnimationFrame(() => {
      const availableWidth = Number.parseFloat(getComputedStyle(container).width);
      const availableHeight = Number.parseFloat(getComputedStyle(container).height);
      if (availableWidth === 0 || availableHeight === 0) return;

      // 複数行では縮小に応じて改行位置が変わるため、上限サイズの計測値を
      // 比例計算して収める方法は使わず、候補ごとの実組版で判定する。
      const lineCount = oneLine
        ? 1
        : Math.max(
            1,
            Math.round(
              Number.parseFloat(getComputedStyle(measurer).height) /
                candidateLineHeight,
            ),
          );
      const visibleHeight =
        lineCount * candidateLineHeight - candidateFontSize * 0.2;
      const fitsWidth = oneLine
        ? Number.parseFloat(getComputedStyle(measurer).width) <=
          availableWidth + CSS_LAYOUT_EPSILON_PX
        : true;
      const fits =
        fitsWidth &&
        lineCount <= maxLines &&
        visibleHeight <= availableHeight + CSS_LAYOUT_EPSILON_PX;

      if (fits || candidateIndex === candidateSizes.length - 1) {
        setFontSizePx((current) =>
          current === candidateFontSize ? current : candidateFontSize,
        );
        return;
      }
      setCandidateIndex(candidateIndex + 1);
    });

    return (): void => {
      cancelAnimationFrame(frame);
    };
  }, [
    candidateFontSize,
    candidateIndex,
    candidateLineHeight,
    candidateSizes.length,
    container,
    containerWidth,
    maxLines,
    measurementRevision,
    measurer,
    oneLine,
  ]);

  useEffect(() => {
    if (container === null) return;

    const restartMeasurement = (): void => {
      setCandidateIndex(0);
      setMeasurementRevision((current) => current + 1);
    };
    const frame = requestAnimationFrame(restartMeasurement);
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(restartMeasurement);
    observer?.observe(container);
    if (canUseDocumentFonts()) void document.fonts.ready.then(restartMeasurement);

    return (): void => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [
    container,
    maxFontSizePx,
    maxLines,
    minFontSizePx,
    resolvedLineHeight,
    text,
  ]);

  const typography = {
    color: DESIGN_PALETTE.black,
    fontWeight,
    letterSpacing,
    lineHeight: `${(resolvedLineHeight * fontSizePx) / maxFontSizePx}px`,
    textAlign: align,
  } as const satisfies CSSProperties;
  const glyphCenterOffset = preserveGlyphCenter === false
    ? 0
    : fittedTextGlyphCenterOffsetY({
        maxFontSize: maxFontSizePx,
        fittedFontSize: fontSizePx,
        centerAtMaxSize: (preserveGlyphCenter === 'capital'
          ? fittedTextCapitalCenterY
          : fittedTextLowercaseCenterY)({ fontSize: maxFontSizePx, lineHeight: resolvedLineHeight }),
      });

  return (
    <>
      <div
        ref={setContainer}
        data-testid={testId}
        style={{
          ...typography,
          fontSize: fontSizePx,
          width: '100%',
          height: '100%',
          boxSizing: 'border-box',
          display: verticallyCentered ? 'flex' : 'block',
          alignItems: verticallyCentered ? 'center' : undefined,
          whiteSpace: oneLine ? 'nowrap' : 'normal',
          overflowX: oneLine ? 'clip' : 'hidden',
          overflowY: oneLine ? 'visible' : 'hidden',
          textOverflow: 'ellipsis',
          ...style,
        }}
      >
        <div
          style={{
            whiteSpace: oneLine ? 'nowrap' : 'normal',
            overflowX: oneLine ? 'clip' : 'hidden',
            overflowY: oneLine ? 'visible' : 'hidden',
            overflowWrap: 'anywhere',
            textOverflow: 'ellipsis',
            display: oneLine ? 'block' : '-webkit-box',
            width: verticallyCentered ? '100%' : undefined,
            // 行数の制限は -webkit-box と縦向きの組でしか効かない。
            // eslint-disable-next-line @typescript-eslint/no-deprecated
            WebkitBoxOrient: oneLine ? undefined : 'vertical',
            WebkitLineClamp: oneLine ? undefined : maxLines,
            transform: verticallyCentered
              ? undefined
              : `translateY(${glyphCenterOffset - fontSizePx * BROADCAST_TEXT_FIT_TEXT_RISE_RATIO}px)`,
          }}
        >
          {text}
        </div>
      </div>
      <div
        ref={setMeasurer}
        aria-hidden
        data-testid={`${testId}-measure`}
        style={{
          ...typography,
          position: 'absolute',
          top: 0,
          left: 0,
          visibility: 'hidden',
          pointerEvents: 'none',
          whiteSpace: oneLine ? 'nowrap' : 'normal',
          overflowWrap: 'anywhere',
          fontSize: candidateFontSize,
          lineHeight: `${candidateLineHeight}px`,
          width: oneLine ? 'max-content' : containerWidth,
        }}
      >
        {text}
      </div>
    </>
  );
};
