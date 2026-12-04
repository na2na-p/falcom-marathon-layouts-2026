import { z } from 'zod';

import type { AppError } from '@/domain/shared/app-error';
import { parseToResult } from '@/domain/shared/parse-result';
import type { Result } from '@/domain/shared/result';

// ISO 8601 のインスタント(タイムゾーン付き)を検証する基底スキーマ。
// 壁時計時刻は Replicant へ ISO 8601 文字列で受け渡すため保持値も文字列とし、
// タイムゾーンを必須にして「解釈可能な一意のインスタント」だけを受け入れる。
// WallClockTime 系 VO(ScheduledStartTime 等)で共有する。
export const isoInstantSchema = z.iso.datetime({
  offset: true,
  error: 'ISO 8601(タイムゾーン付き)の文字列である必要がある',
});

const wallClockTimeSchema = isoInstantSchema.brand<'WallClockTime'>();

export type WallClockTime = z.infer<typeof wallClockTimeSchema>;

// ISO 8601 文字列から壁時計時刻を構築する(解釈可能な時刻のみ)。
export const createWallClockTime = (
  value: string,
): Result<WallClockTime, AppError> => parseToResult(wallClockTimeSchema, value);

// WallClockTime(ISO 8601 文字列)を epoch ms へ変換する純関数。時刻差・大小比較の計算で用い、
// 変換ロジックを VO へ集約する(各所での new Date 直書きを排除)。
// 解釈不能な文字列に対しては Date と同型に NaN を返す(検証・丸め・防御はここでは足さず呼び出し側に委ねる)。
// 引数を string にするのは、ブランド付き WallClockTime に加え復元境界の生 ISO 文字列も受けるため。
export const toEpochMs = (time: string): number => new Date(time).getTime();

// 基準時刻に対して未来でない(同一インスタント以前である)ことを判定する純関数。
// 実開始アンカーは「現在以前に確定した時刻」でなければならない不変条件で使用する。
// Date はドメイン内の比較計算にのみ用い、外部へは保持している ISO 8601 文字列を渡す。
export const isNotFutureOf = (
  time: WallClockTime,
  reference: WallClockTime,
): boolean => toEpochMs(time) <= toEpochMs(reference);
