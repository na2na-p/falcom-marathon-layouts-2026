import type { z } from 'zod';

import type { AppError } from '@/domain/shared/app-error';
import { parseToResult } from '@/domain/shared/parse-result';
import type { Result } from '@/domain/shared/result';
import { isoInstantSchema } from '@/domain/time/wall-clock-time';

// 開始予定時刻。WallClockTime 系の VO で ISO 8601 検証は共通だが、実開始時刻など
// 他の時刻と型レベルで取り違えないよう独立ブランドを与える。
const scheduledStartTimeSchema = isoInstantSchema.brand<'ScheduledStartTime'>();

export type ScheduledStartTime = z.infer<typeof scheduledStartTimeSchema>;

// ISO 8601 文字列から開始予定時刻を構築する(解釈可能な時刻のみ)。
export const createScheduledStartTime = (
  value: string,
): Result<ScheduledStartTime, AppError> =>
  parseToResult(scheduledStartTimeSchema, value);
