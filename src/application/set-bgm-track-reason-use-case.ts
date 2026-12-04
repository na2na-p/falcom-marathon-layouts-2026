import type { BgmApplied } from '@/application/bgm-control-contract';
import type { BgmTrackReasons } from '@/domain/bgm/bgm-track-reasons';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';

export type BgmTrackReasonStore = {
  readonly load: () => BgmTrackReasons;
  readonly save: (reasons: BgmTrackReasons) => Result<void, AppError>;
};

export class SetBgmTrackReasonUseCase {
  constructor(private readonly store: BgmTrackReasonStore) {}

  execute(trackUri: string, reason: string): Result<BgmApplied, AppError> {
    const current = this.store.load();
    const next = current.setReason(trackUri, reason);
    if (next === current) return ok({ applied: true });
    const saved = this.store.save(next);
    return isErr(saved) ? saved : ok({ applied: true });
  }
}
