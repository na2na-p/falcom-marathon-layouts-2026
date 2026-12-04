export const GAME_ASPECT_RATIOS = ['16:9', '4:3', '21:9', '8:5'] as const;

export type AspectRatio = (typeof GAME_ASPECT_RATIOS)[number];

export const DEFAULT_GAME_ASPECT_RATIO: AspectRatio = '16:9';

export const parseAspectRatioValue = (value: string): AspectRatio | undefined =>
  GAME_ASPECT_RATIOS.find((candidate) => candidate === value);
