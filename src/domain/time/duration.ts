import { z } from 'zod';

import type { AppError } from '@/domain/shared/app-error';
import { parseToResult } from '@/domain/shared/parse-result';
import type { Result } from '@/domain/shared/result';
import { isOk } from '@/domain/shared/result';

// 時間量(整数秒・秒未満は保持しない)。準備時間/経過時間/EST/切替間隔など
// 性質の異なる時間量を型レベルで取り違えないよう zod brand でブランド付けする。
// 秒未満を扱わないのは Replicant 連携の単位を秒に固定するため。
const integerSecondsSchema = z
  .number({ error: 'Duration の秒数は数値である必要がある' })
  .int({ error: 'Duration の秒数は整数秒である必要がある(秒未満は保持しない)' });

// 0 以上(非負)。準備時間や経過時間など 0 を正当な値として許容する時間量に使う。
const nonNegativeDurationSchema = integerSecondsSchema
  .min(0, { error: 'Duration の秒数は 0 以上である必要がある' })
  .brand<'Duration'>();

// 0 超(正)。EST や切替間隔など 0 を許容しない時間量に使う。
const positiveDurationSchema = integerSecondsSchema
  .gt(0, { error: 'Duration の秒数は 0 より大きい必要がある' })
  .brand<'Duration'>();

// 非負/正のどちらの生成経路も同一の Duration ブランド型を返す(値の性質は生成時の不変条件で担保)。
export type Duration = z.infer<typeof nonNegativeDurationSchema>;

// 0 以上の整数秒から構築する(非負・準備/経過時間用)。
export const createDuration = (seconds: number): Result<Duration, AppError> =>
  parseToResult(nonNegativeDurationSchema, seconds);

// 0 超の整数秒から構築する(正・EST/切替間隔用)。
export const createPositiveDuration = (
  seconds: number,
): Result<Duration, AppError> =>
  parseToResult(positiveDurationSchema, seconds);

// Duration(0) を Result を剥がした形で得る共有ヘルパ。0 は非負 Duration の正当値のため構築は
// 必ず成功するが、万一の失敗は不変条件違反として throw する(呼出側で 0 を直値として扱える)。
export const zeroDuration = (): Duration => {
  const result = createDuration(0);
  if (!isOk(result)) {
    throw new Error('Duration(0) の構築が想定外に失敗しました');
  }
  return result.data;
};
