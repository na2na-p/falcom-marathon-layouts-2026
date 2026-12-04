import type { BgmBarFrameOnlyDTO } from '@/application/bgm-overlay-frame-contract';
import type { BgmStatusDTO } from '@/application/bgm-playback-read-contract';
import type { BgmTrackReasonsDTO } from '@/application/bgm-track-reason-read-contract';

export const selectBgmTrackReason = (
  bgmStatus: BgmStatusDTO | undefined,
  frameOnly: BgmBarFrameOnlyDTO | undefined,
  reasons: BgmTrackReasonsDTO | undefined,
): string | null => {
  if (
    bgmStatus?.playbackState !== 'playing' ||
    bgmStatus.nowPlaying === null ||
    frameOnly?.enabled === true
  ) return null;
  const trackUri = bgmStatus.nowPlaying.trackUri;
  if (trackUri === '') return null;
  const reason = reasons?.entries
    .find((entry) => entry.trackUri === trackUri)
    ?.reason.trim();
  return reason === undefined || reason === '' ? null : reason;
};
