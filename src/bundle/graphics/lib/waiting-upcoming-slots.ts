import type { DesignRect } from '@/bundle/graphics/lib/design-coordinate-placement';

type WaitingUpcomingSlot = {
  readonly frame: DesignRect;
  readonly content: { readonly title: DesignRect; readonly category: DesignRect };
};

export const WaitingUpcomingSlots = [
  {
    frame: { x: 12, y: 420, width: 850, height: 120 },
    content: {
      title: { x: 30, y: 14.467, width: 790, height: 42.8 },
      category: { x: 30, y: 78, width: 790, height: 31.667 },
    },
  },
  {
    frame: { x: 12, y: 600, width: 850, height: 120 },
    content: {
      title: { x: 30, y: 14.467, width: 790, height: 42.8 },
      category: { x: 30, y: 78, width: 790, height: 31.667 },
    },
  },
  {
    frame: { x: 12, y: 780, width: 850, height: 120 },
    content: {
      title: { x: 30, y: 14.467, width: 790, height: 42.8 },
      category: { x: 30, y: 78, width: 790, height: 31.667 },
    },
  },
] as const satisfies readonly WaitingUpcomingSlot[];
