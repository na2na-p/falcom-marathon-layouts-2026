import type { BgmTrackReasonsDTO } from '@/application/bgm-track-reason-read-contract';
import type { BgmTrackReasonStore } from '@/application/set-bgm-track-reason-use-case';
import { BgmTrackReasons } from '@/domain/bgm/bgm-track-reasons';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { ok } from '@/domain/shared/result';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

export const createBgmTrackReasonReplicantStore = (
  replicant: ReplicantValueStore<BgmTrackReasonsDTO>,
): BgmTrackReasonStore => ({
  load: () => new BgmTrackReasons(replicant.value?.entries ?? []),
  save: (reasons): Result<void, AppError> => {
    // eslint-disable-next-line functional/immutable-data -- Proxy を保存先へ持ち込まない NodeCG の永続化境界
    replicant.value = { entries: reasons.toSnapshot() };
    return ok(undefined);
  },
});
