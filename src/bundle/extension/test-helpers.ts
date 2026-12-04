// テスト共通の Mock NodeCG ack ヘルパ。各 handler テストで AckLike 互換 mock を作る処理を集約する。
// 本番コードは本ファイルを import しないこと(vitest 依存のため bundle には含めない)。

import { vi } from 'vitest';
import { z } from 'zod';

import type { AckLike } from '@/bundle/extension/respond';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

export type AckMock = {
  readonly ack: AckLike;
  readonly spy: ReturnType<typeof vi.fn>;
};

// 単純な callable mock。AckLike が callable 単体型のため vi.fn() がそのまま AckLike を満たす
// (mock spy の追加メソッド mock/* は構造的部分型では無関係)。
export const createAckMock = (): AckMock => {
  const spy = vi.fn();
  return { ack: spy, spy };
};

// 最後の ack 呼び出しから response(第二引数)を取り出す。spy.mock.calls の戻り型は any[][] のため
// destructuring が no-unsafe-assignment を踏むのを避けるため unknown へ持ち上げて返す
export const lastAckResponse = (spy: ReturnType<typeof vi.fn>): unknown => {
  const last = spy.mock.calls[0];
  if (last === undefined || !Array.isArray(last)) return undefined;
  const second: unknown = last[1];
  return second;
};

// 最後の ack 呼び出しの第一引数(err)を取り出す(NodeCG 規約上 null 想定)。
export const lastAckErr = (spy: ReturnType<typeof vi.fn>): unknown => {
  const last = spy.mock.calls[0];
  if (last === undefined || !Array.isArray(last)) return undefined;
  const first: unknown = last[0];
  return first;
};

const ackResultSchema = z.discriminatedUnion('success', [
  z.object({ success: z.literal(true), data: z.record(z.string(), z.unknown()) }),
  z.object({ success: z.literal(false), error: z.object({
    code: z.enum(['VALIDATION', 'NOT_FOUND', 'CONFLICT', 'EXTERNAL', 'INTERNAL', 'NOT_IMPLEMENTED', 'INVARIANT']),
    message: z.string(),
  }).loose() }),
]);

export const readAckResult = (spy: ReturnType<typeof vi.fn>): Result<Readonly<Record<string, unknown>>, AppError> =>
  ackResultSchema.parse(lastAckResponse(spy));
