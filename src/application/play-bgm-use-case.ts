import type { BgmApplied } from '@/application/bgm-control-contract';
import type { BgmPlaybackModeStore } from '@/application/bgm-playback-mode-store';
import type { BgmPlayerGateway } from '@/application/bgm-player-gateway';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, isOk, ok } from '@/domain/shared/result';

export type PlayBgmUseCaseDeps = {
  readonly gateway: BgmPlayerGateway;
  readonly playlistUri: string | undefined;
  readonly playbackModes: BgmPlaybackModeStore;
};

export class PlayBgmUseCase {
  constructor(private readonly deps: PlayBgmUseCaseDeps) {}

  async execute(): Promise<Result<BgmApplied, AppError>> {
    if (this.deps.playlistUri === undefined) {
      return err(appError('VALIDATION', 'BGM が未設定です(BGM_PLAYLIST_URI を確認してください)'));
    }
    const status = await this.deps.gateway.fetchStatus();
    if (isErr(status)) return status;
    if (status.data.playbackState === 'paused') {
      const resumed = await this.deps.gateway.resume();
      if (isOk(resumed)) return ok({ applied: true });
    }
    const played = await this.deps.gateway.play(this.deps.playlistUri, this.deps.playbackModes.read());
    return isErr(played) ? played : ok({ applied: true });
  }
}
