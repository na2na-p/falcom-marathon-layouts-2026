import type { CSSProperties } from 'react';

import { crossfadeStyle } from '@/bundle/graphics/lib/rotating-content-display';

export const performerAccountSlotStyle = (visible: boolean): CSSProperties => ({
  position: 'absolute',
  inset: 0,
  ...crossfadeStyle(visible),
});

