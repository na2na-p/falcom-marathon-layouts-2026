import { bgmPcmStreamFormat } from '@/application/bgm-pcm-stream-format';

const resolveBgmPlaybackChannels = (format: { readonly channelCount: number }): {
  readonly channelCount: number;
  readonly left: number;
  readonly right: number;
  readonly frameAt: (sampleOffset: number) => number;
  readonly channelAt: (sampleOffset: number) => number;
} => {
  if (format.channelCount !== 2) throw new Error('BGM 再生はステレオ形式が必要です');
  const channelCount = format.channelCount;
  return Object.freeze({
    channelCount, left: 0, right: 1,
    frameAt: (offset) => Math.floor(offset / channelCount),
    channelAt: (offset) => offset % channelCount,
  });
};

export const BgmPlaybackChannels = resolveBgmPlaybackChannels(bgmPcmStreamFormat);
