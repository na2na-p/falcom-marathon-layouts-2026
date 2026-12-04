import type { ReactElement } from 'react';

import type { FittedBroadcastTextProps } from '@/bundle/graphics/components/fitted-broadcast-text';
import { FittedBroadcastText } from '@/bundle/graphics/components/fitted-broadcast-text';
import type { DesignRect } from '@/bundle/graphics/lib/design-coordinate-placement';
import { designRectStyle } from '@/bundle/graphics/lib/design-coordinate-placement';
import { DESIGN_PALETTE } from '@/bundle/graphics/lib/design-palette';

type TextAlign = 'left' | 'center' | 'right';

export const DesignText = ({
  rect,
  text,
  fontSize,
  lineHeight,
  minFontSize,
  maxLines = 1,
  testId,
  color = DESIGN_PALETTE.black,
  align = 'center',
  verticallyCentered = false,
  preserveGlyphCenter = false,
}: {
  readonly rect: DesignRect;
  readonly text: string;
  readonly fontSize: number;
  readonly lineHeight?: number;
  readonly minFontSize?: number;
  readonly maxLines?: number;
  readonly testId?: string;
  readonly color?: string;
  readonly align?: TextAlign;
  readonly verticallyCentered?: boolean;
  readonly preserveGlyphCenter?: FittedBroadcastTextProps['preserveGlyphCenter'];
}): ReactElement => (
  <FittedBroadcastText
    text={text}
    maxFontSizePx={fontSize}
    maxLines={maxLines}
    fontWeight={700}
    letterSpacing={0}
    align={align}
    verticallyCentered={verticallyCentered}
    preserveGlyphCenter={preserveGlyphCenter}
    data-testid={testId ?? 'design-text'}
    style={{ ...designRectStyle(rect), color }}
    {...(minFontSize === undefined ? {} : { minFontSizePx: minFontSize })}
    {...(lineHeight === undefined ? {} : { lineHeight })}
  />
);
