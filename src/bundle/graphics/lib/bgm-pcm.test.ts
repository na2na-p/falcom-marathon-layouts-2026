import { describe, expect, expectTypeOf, it } from 'vitest';

import type { bgmPcmStreamFormat } from '@/application/bgm-pcm-stream-format';
import { createPcmFrameAssembler } from '@/bundle/graphics/lib/bgm-pcm';
import type { bgmPcmSampleDecoders } from '@/bundle/graphics/lib/bgm-pcm-sample-decoder';

// s16 値列をリトルエンディアンのバイト列へ詰める(配信フォーマット s16le の再現)。
const s16leBufferOf = (values: readonly number[]): ArrayBuffer => {
  const view = new DataView(new ArrayBuffer(values.length * 2));
  values.forEach((value, index) => {
    view.setInt16(index * 2, value, true);
  });
  return view.buffer;
};

describe('createPcmFrameAssembler', () => {
  it('配信するエンコーディングにはデコーダが必要で、未対応形式は選択できない', () => {
    expectTypeOf<typeof bgmPcmStreamFormat.sampleEncoding>().toExtend<keyof typeof bgmPcmSampleDecoders>();
    expectTypeOf<'f32le'>().not.toExtend<keyof typeof bgmPcmSampleDecoders>();
  });

  it('s16le の両極値・ゼロ・バイト順をフレーム列の順序どおり変換する', () => {
    const assembler = createPcmFrameAssembler();
    const bytes = Uint8Array.from([0x00, 0x80, 0xff, 0x7f, 0x00, 0x00, 0x01, 0x02]);
    const result = assembler.feed(bytes.buffer);
    expect(Array.from(result)).toEqual([-1, 32767 / 32768, 0, 513 / 32768]);
    expect(result[1]).toBeLessThan(1);
    expect(assembler.feed(new ArrayBuffer(0))).toHaveLength(0);
  });

  // バイトストリームを指定サイズ列で分割した断片(ArrayBuffer)列を作る。
  const splitInto = (
    bytes: Uint8Array,
    sizes: readonly number[],
  ): readonly ArrayBuffer[] => {
    const offsets = sizes.reduce<readonly number[]>(
      (acc, size) => [...acc, (acc.at(-1) ?? 0) + size],
      [0],
    );
    return sizes.map((size, index) => {
      const start = offsets[index] ?? 0;
      const copy = new Uint8Array(bytes.subarray(start, start + size));
      return copy.buffer;
    });
  };

  it('フレーム非整列の奇数長チャンク列(7B+9B+4B)を持ち越しで正しいサンプル列に復元する', () => {
    // 5 フレーム(20 バイト)ぶんの s16le ストリーム。チャンク単位で独立にパースする実装では
    // 2 チャンク目以降が 1 バイトずれて成立しない(持ち越しアキュムレータの lock-in)。
    const sourceSamples = [
      1000, -1000, 2000, -2000, 3000, -3000, 4000, -4000, 5000, -5000,
    ];
    const stream = new Uint8Array(s16leBufferOf(sourceSamples));
    const assembler = createPcmFrameAssembler();
    const restored = splitInto(stream, [7, 9, 4]).flatMap((chunk) =>
      Array.from(assembler.feed(chunk)),
    );
    expect(restored).toEqual(sourceSamples.map((value) => value / 32768));
  });

  it('フレーム(4B)未満しか切り出せない間は空を返し、境界成立時にまとめて返す', () => {
    const stream = new Uint8Array(s16leBufferOf([1000, -1000, 2000, -2000]));
    const chunks = splitInto(stream, [3, 3, 2]);
    const assembler = createPcmFrameAssembler();
    // 3 バイトではフレームが成立しない(全量持ち越し)。
    expect(assembler.feed(chunks[0] ?? new ArrayBuffer(0))).toHaveLength(0);
    // 3+3=6 バイト → 1 フレーム(4B)成立・2 バイト持ち越し。
    const second = assembler.feed(chunks[1] ?? new ArrayBuffer(0));
    expect(Array.from(second)).toEqual([1000 / 32768, -1000 / 32768]);
    // 2+2=4 バイト → 2 フレーム目成立・持ち越しなし。
    const third = assembler.feed(chunks[2] ?? new ArrayBuffer(0));
    expect(Array.from(third)).toEqual([2000 / 32768, -2000 / 32768]);
  });

  it('整列済み(4 の倍数長)チャンクは持ち越しなしでそのまま変換する', () => {
    const assembler = createPcmFrameAssembler();
    const result = assembler.feed(s16leBufferOf([16384, -16384]));
    expect(Array.from(result)).toEqual([0.5, -0.5]);
  });
});
