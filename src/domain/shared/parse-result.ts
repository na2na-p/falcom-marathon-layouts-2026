import type { z } from 'zod';

import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';

// zod スキーマの検証結果を本プロジェクト共通の Result<T, AppError> へ変換する。
// 後続の VO(識別子・時間 VO 等)でも safeParse→Result 変換を共有するため shared に集約する。
// 検証失敗は VALIDATION とし、最初の issue メッセージを採用する(zod のスキーマ側で日本語化する)。
export const parseToResult = <S extends z.ZodType>(
  schema: S,
  value: unknown,
): Result<z.infer<S>, AppError> => {
  const parsed = schema.safeParse(value);
  return parsed.success
    ? ok(parsed.data)
    : err(
        appError(
          'VALIDATION',
          parsed.error.issues[0]?.message ?? '検証に失敗しました',
        ),
      );
};
