import { z } from 'zod';

import type { AppError } from '@/domain/shared/app-error';
import { parseToResult } from '@/domain/shared/parse-result';
import type { Result } from '@/domain/shared/result';

// 出演者の区分(走者/解説)。掲載や進行のような状態遷移は持たず列挙のみ。
const roleSchema = z.enum(['runner', 'commentator']);

export type PerformerRole = z.infer<typeof roleSchema>;

// 区分文字列を検証して構築する(列挙外は VALIDATION)。
export const createPerformerRole = (value: string): Result<PerformerRole, AppError> =>
  parseToResult(roleSchema, value);
