import { z } from 'zod';

import type { AppError } from '@/domain/shared/app-error';
import { parseToResult } from '@/domain/shared/parse-result';
import type { Result } from '@/domain/shared/result';

// ゲーム識別子。マスタに ID 列が無く取込時にタイトル等から安定生成する文字列を、
// 他の識別子と型レベルで取り違えないよう zod brand でブランド付けする。
const gameIdSchema = z
  .string()
  .min(1, { error: 'GameId は空文字にできない' })
  .brand<'GameId'>();

export type GameId = z.infer<typeof gameIdSchema>;

// 新規採番した識別子文字列を検証して構築する。
export const createGameId = (value: string): Result<GameId, AppError> =>
  parseToResult(gameIdSchema, value);
