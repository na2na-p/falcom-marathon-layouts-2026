import type { AspectRatio } from '@/domain/game/aspect-ratio-values';
import { DEFAULT_GAME_ASPECT_RATIO } from '@/domain/game/aspect-ratio-values';

export type RenderableAspectRatio = AspectRatio;

export const resolveAspectRatio = ({
  override,
  catalogAspectRatio,
}: {
  readonly override: AspectRatio | undefined;
  readonly catalogAspectRatio: AspectRatio | undefined;
}): RenderableAspectRatio =>
  override ?? catalogAspectRatio ?? DEFAULT_GAME_ASPECT_RATIO;
