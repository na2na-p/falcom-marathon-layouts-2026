import { z } from 'zod';

import type { AppError } from '@/domain/shared/app-error';
import { parseToResult } from '@/domain/shared/parse-result';
import type { Result } from '@/domain/shared/result';

// 出演者識別子。出演者を他の識別子と型レベルで取り違えないよう zod brand でブランド付けする。
const performerIdSchema = z
  .string()
  .min(1, { error: 'PerformerId は空文字にできない' })
  .brand<'PerformerId'>();

export type PerformerId = z.infer<typeof performerIdSchema>;

// 新規採番した識別子文字列を検証して構築する。
export const createPerformerId = (
  value: string,
): Result<PerformerId, AppError> => parseToResult(performerIdSchema, value);
