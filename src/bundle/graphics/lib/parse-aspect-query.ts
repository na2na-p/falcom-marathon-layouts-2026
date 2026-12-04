import type { AspectRatio } from '@/domain/game/aspect-ratio-values';
import { parseAspectRatioValue } from '@/domain/game/aspect-ratio-values';

export const parseAspectOverride = (search: string): AspectRatio | undefined => {
  const raw = new URLSearchParams(search).get('aspect');
  if (raw === null) return undefined;
  return parseAspectRatioValue(raw);
};
