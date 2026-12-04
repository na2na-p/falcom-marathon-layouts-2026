import type { CSSProperties } from 'react';

import type { DesignRect } from '@/bundle/graphics/lib/design-coordinate-placement';
import { designRectStyle } from '@/bundle/graphics/lib/design-coordinate-placement';

export const imageRectStyle = (rect: DesignRect): CSSProperties => ({
  ...designRectStyle(rect),
  objectFit: 'contain',
});
