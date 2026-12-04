const sampleByteWidths = { s16le: 2 } as const;
const sampleEncoding = 's16le';

export const bgmPcmStreamFormat = {
  sampleRate: 44_100,
  channelCount: 2,
  sampleEncoding,
  sampleBytes: sampleByteWidths[sampleEncoding],
} as const;

export const bgmPcmFrameBytes = bgmPcmStreamFormat.channelCount * bgmPcmStreamFormat.sampleBytes;
export const bgmPcmBytesPerSecond = bgmPcmStreamFormat.sampleRate * bgmPcmFrameBytes;
