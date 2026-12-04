import type { CSSProperties } from 'react';
import { useEffect, useState } from 'react';

import { crossfadeStyle, ROTATION_CROSSFADE } from '@/bundle/graphics/lib/rotating-content-display';

export const useRotatingNoticeTransition = (visible: boolean): {
  readonly keepScrolling: boolean;
  readonly style: CSSProperties;
} => {
  const [fading, setFading] = useState(visible);
  if (visible && !fading) setFading(true);
  useEffect(() => {
    if (visible) return;
    const timer = setTimeout(() => { setFading(false); }, ROTATION_CROSSFADE.durationSeconds * 1000);
    return (): void => { clearTimeout(timer); };
  }, [visible]);
  return { keepScrolling: visible || fading, style: crossfadeStyle(visible) };
};
