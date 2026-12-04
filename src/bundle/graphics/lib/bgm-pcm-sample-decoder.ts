import type { bgmPcmStreamFormat } from '@/application/bgm-pcm-stream-format';

export const bgmPcmSampleDecoders = {
  s16le: (view: DataView, byteOffset: number): number => view.getInt16(byteOffset, true) / 32768,
} as const satisfies Readonly<Record<
  typeof bgmPcmStreamFormat.sampleEncoding,
  (view: DataView, byteOffset: number) => number
>>;
