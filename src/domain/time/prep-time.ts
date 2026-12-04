import { z } from 'zod';

import type { AppError } from '@/domain/shared/app-error';
import { parseToResult } from '@/domain/shared/parse-result';
import type { Result } from '@/domain/shared/result';

// 準備時間(整数秒・符号付き)。前倒し等で負値が正当なため、非負を不変条件とする Duration とは
// 別の VO として分ける。値の意味は呼び出し側(既定準備時間/進行)が担い、
// ここでは「整数秒であること」のみを担保する(符号は制約しない)。
// 秒未満を保持しないのは Replicant 連携の単位を秒に固定するため(Duration と同方針)。
const prepTimeSchema = z
  .number({ error: 'PrepTime の秒数は数値である必要がある' })
  .int({ error: 'PrepTime の秒数は整数秒である必要がある(秒未満は保持しない)' })
  .brand<'PrepTime'>();

export type PrepTime = z.infer<typeof prepTimeSchema>;

// 整数秒(負値可)から構築する。
export const createPrepTime = (seconds: number): Result<PrepTime, AppError> =>
  parseToResult(prepTimeSchema, seconds);
