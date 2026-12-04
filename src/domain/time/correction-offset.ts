import { z } from 'zod';

import type { AppError } from '@/domain/shared/app-error';
import { parseToResult } from '@/domain/shared/parse-result';
import type { Result } from '@/domain/shared/result';
import { isOk } from '@/domain/shared/result';

// メインタイマーの手修正用補正オフセット(符号付き整数秒)。
// 経過時間に対する差分量(正=後ろへ・負=手前へ)を表す。準備時間 PrepTime とは独立した別ドメイン概念。
// 秒未満を保持しないのは Replicant 連携の単位を秒に固定するため(Duration と同方針)。
const correctionOffsetSchema = z
  .number({ error: 'CorrectionOffset の秒数は数値である必要がある' })
  .int({
    error: 'CorrectionOffset の秒数は整数秒である必要がある(秒未満は保持しない)',
  })
  .brand<'CorrectionOffset'>();

export type CorrectionOffset = z.infer<typeof correctionOffsetSchema>;

// 符号付き整数秒から構築する(負値も正当)。
export const createCorrectionOffset = (
  seconds: number,
): Result<CorrectionOffset, AppError> =>
  parseToResult(correctionOffsetSchema, seconds);

// 補正なし(0秒)の補助値。MainTimer.create の初期値および reset 用。
// 0 は整数のため構造的不変条件上 createCorrectionOffset(0) は必ず ok となる(`as` を使わずブランド化する経路)。
export const zeroCorrectionOffset = (): CorrectionOffset => {
  const result = createCorrectionOffset(0);
  if (!isOk(result)) {
    throw new Error('CorrectionOffset(0) の構築が想定外に失敗しました');
  }
  return result.data;
};
