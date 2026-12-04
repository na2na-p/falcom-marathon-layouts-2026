import type { BgmNowPlayingDTO, BgmPlaybackModesDTO, BgmStatusDTO } from '@/application/bgm-playback-read-contract';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

export type BgmPlaybackState = BgmStatusDTO['playbackState'];
export type BgmNowPlaying = BgmNowPlayingDTO;

export type BgmPlayerStatus = {
  readonly playbackState: BgmPlaybackState;
  readonly volumePercent: number;
  readonly nowPlaying: BgmNowPlaying | null;
};

export type BgmPlayerGateway = {
  readonly play: (uri: string, modes: BgmPlaybackModesDTO) => Promise<Result<void, AppError>>;
  readonly playFrom: (
    contextUri: string,
    skipToUri: string,
    modes: BgmPlaybackModesDTO,
  ) => Promise<Result<void, AppError>>;
  readonly resume: () => Promise<Result<void, AppError>>;
  readonly pause: () => Promise<Result<void, AppError>>;
  readonly next: () => Promise<Result<void, AppError>>;
  readonly previous: () => Promise<Result<void, AppError>>;
  readonly setRepeat: (enabled: boolean) => Promise<Result<void, AppError>>;
  readonly setShuffle: (enabled: boolean) => Promise<Result<void, AppError>>;
  readonly setVolume: (volumePercent: number) => Promise<Result<void, AppError>>;
  readonly fetchStatus: () => Promise<Result<BgmPlayerStatus, AppError>>;
};
