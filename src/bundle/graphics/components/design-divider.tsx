import type { ReactElement } from 'react';

import type { DesignRect } from '@/bundle/graphics/lib/design-coordinate-placement';
import { designRectStyle } from '@/bundle/graphics/lib/design-coordinate-placement';
import { DESIGN_PALETTE } from '@/bundle/graphics/lib/design-palette';

export const DesignDivider = ({
  rect,
  testId,
}: {
  readonly rect: DesignRect;
  readonly testId?: string;
}): ReactElement => (
  <div data-testid={testId} style={{ ...designRectStyle(rect), background: DESIGN_PALETTE.orange }} />
);
