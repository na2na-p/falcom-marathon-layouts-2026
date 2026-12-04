import { resolveBgmPlaybackModes } from '@/application/bgm-playback-mode-defaults';
import type { BgmPlaybackModeStore } from '@/application/bgm-playback-mode-store';
import type { BgmPlaybackModesDTO } from '@/application/bgm-playback-read-contract';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

export const createBgmPlaybackModeReplicantStore = (
  replicant: ReplicantValueStore<BgmPlaybackModesDTO> | undefined,
): BgmPlaybackModeStore => ({
  read: () => resolveBgmPlaybackModes(replicant?.value),
  save: (modes): Result<void, AppError> => {
    if (replicant === undefined) return err(appError('INTERNAL', 'BGM 再生設定を取得できません'));
    // eslint-disable-next-line functional/immutable-data -- NodeCG の永続化境界
    replicant.value = modes;
    return ok(undefined);
  },
});
