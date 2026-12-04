import { z } from 'zod';

import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';

export type ForfeitResultDTO = {
  readonly reason: string;
};

// 理由を必須にすると、当日に理由を聞けない・理由が無い場面でリタイア確定が止まるため空を許す。
const reasonSchema = z
  .string()
  .transform((s) => s.trim())
  .pipe(z.string().min(0).max(200));

// 走者リタイア理由を保持する VO。Run.forfeitRunner で生成。
export class ForfeitResult {
  private constructor(private readonly props: { readonly reason: string }) {}

  static create(reason: string): Result<ForfeitResult, AppError> {
    const parsed = reasonSchema.safeParse(reason);
    if (!parsed.success) {
      return err(
        appError(
          'VALIDATION',
          `ForfeitResult.create: reason が不正 (${parsed.error.issues.map((i) => i.message).join(', ')})`,
        ),
      );
    }
    return ok(new ForfeitResult({ reason: parsed.data }));
  }

  static reconstruct(dto: ForfeitResultDTO): Result<ForfeitResult, AppError> {
    return ForfeitResult.create(dto.reason);
  }

  toSnapshot(): ForfeitResultDTO {
    return { reason: this.props.reason };
  }
}
