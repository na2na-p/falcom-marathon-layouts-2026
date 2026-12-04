import type { CSSProperties } from 'react';

const PERFORMER_CARD_ANIMATION = {
  name: 'performer-card-in',
  durationSeconds: 0.4,
  staggerStepSeconds: 0.15,
  easing: 'ease-out',
  translateYPx: 12,
} as const;

const formatSeconds = (seconds: number): string =>
  `${Number(seconds.toFixed(3))}s`;

export const performerCardKeyframesCss = (): string =>
  `@keyframes ${PERFORMER_CARD_ANIMATION.name}{` +
  `from{opacity:0;transform:translateY(${PERFORMER_CARD_ANIMATION.translateYPx}px);}` +
  `to{opacity:1;transform:translateY(0);}}`;

export const performerCardAnimationStyle = (index: number): CSSProperties => ({
  animation: `${PERFORMER_CARD_ANIMATION.name} ${formatSeconds(
    PERFORMER_CARD_ANIMATION.durationSeconds,
  )} ${PERFORMER_CARD_ANIMATION.easing} both`,
  animationDelay: formatSeconds(
    index * PERFORMER_CARD_ANIMATION.staggerStepSeconds,
  ),
});
