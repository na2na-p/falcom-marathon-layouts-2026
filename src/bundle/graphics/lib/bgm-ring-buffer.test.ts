import { describe, expect, it } from 'vitest';

import { createBgmRingBuffer } from '@/bundle/graphics/lib/bgm-ring-buffer';

// インターリーブドステレオ列(L, R, L, R, ...)を作る。
const samplesOf = (values: readonly number[]): Float32Array =>
  Float32Array.from(values);

// 出力チャンネルを確保して readFrames を呼び、結果と両チャンネルをまとめて返す。
const readOut = (
  ring: ReturnType<typeof createBgmRingBuffer>,
  frames: number,
): {
  readonly left: readonly number[];
  readonly right: readonly number[];
} => {
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  ring.readFrames(left, right);
  return {
    left: Array.from(left),
    right: Array.from(right),
  };
};

describe('createBgmRingBuffer', () => {
  it('prebuffer 充足前は無音を出力し、再生を開始しない', () => {
    // prebuffer 3 フレーム(=300ms 相当のゲート)に対し 2 フレームしか蓄積していない。
    const ring = createBgmRingBuffer({ capacityFrames: 8, prebufferFrames: 3 });
    ring.write(samplesOf([0.1, 0.2, 0.3, 0.4]));

    const out = readOut(ring, 2);
    expect(out.left).toEqual([0, 0]);
    expect(out.right).toEqual([0, 0]);
    ring.write(samplesOf([0.5, 0.6]));
    const started = readOut(ring, 3);
    expect(started.left).toEqual([
      expect.closeTo(0.1, 5), expect.closeTo(0.3, 5), 0.5,
    ]);
    expect(started.right).toEqual([
      expect.closeTo(0.2, 5), expect.closeTo(0.4, 5), expect.closeTo(0.6, 5),
    ]);
  });

  it('prebuffer 充足後に書込順どおりのサンプルを L/R へ振り分けて出力する', () => {
    const ring = createBgmRingBuffer({ capacityFrames: 8, prebufferFrames: 2 });
    ring.write(samplesOf([0.1, -0.1, 0.2, -0.2, 0.3, -0.3]));

    const out = readOut(ring, 3);
    expect(out.left.map((v) => v.toFixed(1))).toEqual(['0.1', '0.2', '0.3']);
    expect(out.right.map((v) => v.toFixed(1))).toEqual(['-0.1', '-0.2', '-0.3']);
    expect(readOut(ring, 1)).toEqual({ left: [0], right: [0] });
  });

  it('再生開始後の underrun は例外を出さず無音で埋める', () => {
    const ring = createBgmRingBuffer({ capacityFrames: 8, prebufferFrames: 1 });
    ring.write(samplesOf([0.5, 0.5]));

    const out = readOut(ring, 3);
    expect(out.left).toEqual([0.5, 0, 0]);
    expect(out.right).toEqual([0.5, 0, 0]);
  });

  it('一度再生を開始したらゲートは外れ、蓄積が尽きても無音を出し続ける', () => {
    const ring = createBgmRingBuffer({ capacityFrames: 8, prebufferFrames: 2 });
    ring.write(samplesOf([0.5, 0.5, 0.25, -0.25]));
    readOut(ring, 2);

    const out = readOut(ring, 2);
    expect(out.left).toEqual([0, 0]);
    expect(out.right).toEqual([0, 0]);
    ring.write(samplesOf([0.75, -0.75]));
    expect(readOut(ring, 1)).toEqual({ left: [0.75], right: [-0.75] });
  });

  it('容量超過の書込は最古のサンプルから破棄する(live edge 追随)', () => {
    const ring = createBgmRingBuffer({ capacityFrames: 2, prebufferFrames: 1 });
    ring.write(samplesOf([0.1, 0.1, 0.2, 0.2]));
    // 容量 2 フレームに 1 フレーム追加 → 最古の (0.1, 0.1) が破棄される。
    ring.write(samplesOf([0.3, 0.3]));

    const out = readOut(ring, 2);
    expect(out.left).toEqual([expect.closeTo(0.2, 5), expect.closeTo(0.3, 5)]);
  });

  it('1 チャンクが容量を超える場合は新しい側だけを残す', () => {
    const ring = createBgmRingBuffer({ capacityFrames: 2, prebufferFrames: 1 });
    ring.write(samplesOf([0.1, 0.1, 0.2, 0.2, 0.3, 0.3]));

    const out = readOut(ring, 2);
    expect(out.left).toEqual([expect.closeTo(0.2, 5), expect.closeTo(0.3, 5)]);
  });

  it('reset は蓄積を破棄し、prebuffer ゲートを再武装する', () => {
    const ring = createBgmRingBuffer({ capacityFrames: 8, prebufferFrames: 2 });
    ring.write(samplesOf([0.1, 0.1, 0.2, 0.2]));
    readOut(ring, 1);

    ring.reset();

    // 再武装後は prebuffer 未満の蓄積では再生を開始しない(再接続直後の挙動)。
    ring.write(samplesOf([0.4, 0.4]));
    const out = readOut(ring, 1);
    expect(out.left).toEqual([0]);
    expect(out.right).toEqual([0]);
    ring.write(samplesOf([0.6, -0.6]));
    expect(readOut(ring, 2)).toEqual({
      left: [expect.closeTo(0.4, 5), expect.closeTo(0.6, 5)],
      right: [expect.closeTo(0.4, 5), expect.closeTo(-0.6, 5)],
    });
  });
});
