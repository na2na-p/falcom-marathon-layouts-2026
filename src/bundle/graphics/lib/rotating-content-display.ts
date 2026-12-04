import type { CSSProperties } from 'react';

const formatSeconds = (seconds: number): string => `${Number(seconds.toFixed(3))}s`;

export const ROTATION_CROSSFADE = {
  durationSeconds: 0.6,
  easing: 'ease-in-out',
} as const;

export const crossfadeStyle = (visible: boolean): CSSProperties => ({
  opacity: visible ? 1 : 0,
  transition: `opacity ${formatSeconds(ROTATION_CROSSFADE.durationSeconds)} ${ROTATION_CROSSFADE.easing}`,
});

export const computeRotationIndex = (
  now: Date,
  intervalSeconds: number | undefined,
  itemsLength: number,
): number => {
  if (itemsLength === 0) return 0;
  if (intervalSeconds === undefined || intervalSeconds <= 0) return 0;
  const raw = Math.floor(now.getTime() / (intervalSeconds * 1000));
  return ((raw % itemsLength) + itemsLength) % itemsLength;
};
