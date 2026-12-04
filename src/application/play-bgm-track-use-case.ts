import type { BgmApplied } from '@/application/bgm-control-contract';
import type { PlayBgmUseCaseDeps } from '@/application/play-bgm-use-case';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';

export class PlayBgmTrackUseCase {
  constructor(private readonly deps: PlayBgmUseCaseDeps) {}

  async execute(trackUri: string): Promise<Result<BgmApplied, AppError>> {
    if (this.deps.playlistUri === undefined) {
      return err(appError('VALIDATION', 'BGM が未設定です(BGM_PLAYLIST_URI を確認してください)'));
    }
    const played = await this.deps.gateway.playFrom(
      this.deps.playlistUri, trackUri, this.deps.playbackModes.read(),
    );
    return isErr(played) ? played : ok({ applied: true });
  }
}
