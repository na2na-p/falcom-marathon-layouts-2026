import type { BgmApplied } from '@/application/bgm-control-contract';
import type { BgmPlaybackModeStore } from '@/application/bgm-playback-mode-store';
import type { BgmPlayerGateway } from '@/application/bgm-player-gateway';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';

type UpdateBgmPlaybackModeUseCaseDeps = {
  readonly gateway: BgmPlayerGateway;
  readonly playlistUri: string | undefined;
  readonly playbackModes: BgmPlaybackModeStore;
};

export class UpdateBgmPlaybackModeUseCase {
  constructor(private readonly deps: UpdateBgmPlaybackModeUseCaseDeps) {}

  async execute(mode: 'repeat' | 'shuffle', enabled: boolean): Promise<Result<BgmApplied, AppError>> {
    if (this.deps.playlistUri === undefined) {
      return err(appError('VALIDATION', 'BGM が未設定です(BGM_PLAYLIST_URI を確認してください)'));
    }
    const status = await this.deps.gateway.fetchStatus();
    if (isErr(status)) return status;
    if (status.data.playbackState !== 'stopped') {
      const applied = mode === 'repeat'
        ? await this.deps.gateway.setRepeat(enabled)
        : await this.deps.gateway.setShuffle(enabled);
      if (isErr(applied)) return applied;
    }
    const saved = this.deps.playbackModes.save({ ...this.deps.playbackModes.read(), [mode]: enabled });
    return isErr(saved) ? saved : ok({ applied: true });
  }
}
