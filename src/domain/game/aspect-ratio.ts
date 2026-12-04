import { z } from 'zod';

import type { AspectRatio } from '@/domain/game/aspect-ratio-values';
import { GAME_ASPECT_RATIOS } from '@/domain/game/aspect-ratio-values';
import type { AppError } from '@/domain/shared/app-error';
import { parseToResult } from '@/domain/shared/parse-result';
import type { Result } from '@/domain/shared/result';

const aspectRatioSchema = z.enum(GAME_ASPECT_RATIOS);

export type { AspectRatio } from '@/domain/game/aspect-ratio-values';

export const createAspectRatio = (
  value: string,
): Result<AspectRatio, AppError> => parseToResult(aspectRatioSchema, value);
