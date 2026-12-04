import { defineReplicantRead } from '@/application/replicant-subscription';

export type BgmNowPlayingDTO = {
  // 楽曲の Spotify URI(空文字は取得不能)。プレイリスト一覧の項目との同一曲判定に使う。
  readonly trackUri: string;
  readonly trackName: string;
  readonly albumName: string;
  readonly artistNames: readonly string[];
};

export type BgmStatusDTO = {
  readonly configured: boolean;
  readonly connected: boolean;
  readonly playbackState: 'stopped' | 'playing' | 'paused';
  readonly nowPlaying: BgmNowPlayingDTO | null;
  readonly volumePercent: number;
  readonly streamPort: number;
};

export type BgmPlaybackModesDTO = {
  readonly repeat: boolean;
  readonly shuffle: boolean;
};

export const bgmStatusRead = defineReplicantRead<BgmStatusDTO>()('bgmStatus');

export const bgmPlaybackModesRead = defineReplicantRead<BgmPlaybackModesDTO>()('bgmPlaybackModes');
