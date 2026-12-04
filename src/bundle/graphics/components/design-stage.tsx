import type { ReactElement, ReactNode } from 'react';

import { STAGE_HEIGHT, STAGE_WIDTH } from '@/bundle/graphics/lib/broadcast-stage-geometry';
import { broadcastTypography } from '@/bundle/graphics/lib/broadcast-typography';
import { DESIGN_PALETTE } from '@/bundle/graphics/lib/design-palette';
import { SCREEN_BACKGROUND_GRADIENT } from '@/bundle/graphics/lib/screen-background';

export const DesignStage = ({
  children,
  testId,
}: {
  readonly children?: ReactNode;
  readonly testId?: string;
}): ReactElement => (
  <div
    data-graphics-stage
    data-testid={testId}
    style={{
      position: 'relative',
      width: STAGE_WIDTH,
      height: STAGE_HEIGHT,
      overflow: 'hidden',
      background: SCREEN_BACKGROUND_GRADIENT,
      color: DESIGN_PALETTE.black,
      fontFamily: broadcastTypography.fontFamily,
      fontWeight: 700,
    }}
  >
    <style>{'html:has([data-graphics-stage]), body:has([data-graphics-stage]) { margin: 0; }'}</style>
    {children}
  </div>
);
