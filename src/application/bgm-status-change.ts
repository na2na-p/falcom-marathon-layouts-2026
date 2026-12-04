import type { BgmNowPlaying, BgmPlaybackState } from '@/application/bgm-player-gateway';

export type BgmStatusChange =
  | { readonly playbackState: BgmPlaybackState }
  | { readonly volumePercent: number }
  | { readonly nowPlaying: BgmNowPlaying };
