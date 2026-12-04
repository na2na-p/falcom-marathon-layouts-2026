import { bgmPcmFrameBytes, bgmPcmStreamFormat } from '@/application/bgm-pcm-stream-format';
import { bgmPcmSampleDecoders } from '@/bundle/graphics/lib/bgm-pcm-sample-decoder';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';

// 待機画面 BGM の PCM フォーマット変換(DOM 非依存)。
// サーバ(pcm-relay)は s16le / 44100Hz / 2ch インターリーブドのバイナリを配信するが、
// WS チャンクは「連続バイトストリームの任意長断片」であり、サンプル境界にもフレーム境界にも
// 整列しない(配信側の読出量は経過時間差分 × readSync の partial read で決まり、奇数長が
// 通常運転で発生する)。各チャンクを独立にサンプル境界始まりとして解釈すると、奇数長チャンクが
// 1 つ来た時点で以後 1 バイトずれの解釈となり大音量ノイズになる(2 バイト整列でも 4 バイト
// 非整列なら L/R が入れ替わる)ため、フレーム(4 バイト = L/R 各 s16)整列は
// createPcmFrameAssembler が持ち越しで担う。
//
// Int16Array ビューではなく DataView を使うのは、Int16Array が実行環境のエンディアンに
// 依存するのに対し、配信フォーマットはリトルエンディアン(s16le)で固定のため。

// 1 フレーム = L/R 各 s16 の 4 バイト。
const PCM_FRAME_BYTES = bgmPcmFrameBytes;

const pcmSamplesOf = (view: DataView): Float32Array<ArrayBuffer> =>
  Float32Array.from(
    { length: Math.floor(view.byteLength / bgmPcmStreamFormat.sampleBytes) },
    (_, index) => bgmPcmSampleDecoders[bgmPcmStreamFormat.sampleEncoding](
      view, index * bgmPcmStreamFormat.sampleBytes,
    ),
  );

type PcmFrameAssembler = {
  // ストリーム断片を連結し、フレーム(4 バイト)境界で切り出せた分だけを float32 で返す
  // (切り出せる分が無ければ空)。端数(0〜3 バイト)は内部に持ち越し、次の断片の先頭へ連結する。
  // 名前が push でないのは、破壊的配列操作を弾く lint(メソッド名ベース)との衝突回避のため。
  readonly feed: (chunk: ArrayBuffer) => Float32Array<ArrayBuffer>;
};

// WS 接続 1 本ぶんのフレーム整列アキュムレータ。持ち越しは接続をまたいで意味を持たない
// (新規接続はストリーム先頭から始まる)ため、接続ごとに作り直すこと。
export const createPcmFrameAssembler = (): PcmFrameAssembler => {
  const carryRef: MutableRef<Uint8Array> = { current: new Uint8Array(0) };

  return {
    feed: (chunk): Float32Array<ArrayBuffer> => {
      const carry = carryRef.current;
      const total = carry.byteLength + chunk.byteLength;
      const usable = total - (total % PCM_FRAME_BYTES);
      const merged = new Uint8Array(total);
      merged.set(carry, 0);
      merged.set(new Uint8Array(chunk), carry.byteLength);
      // eslint-disable-next-line functional/immutable-data -- 内部状態: フレーム端数(0〜3 バイト)の持ち越し
      carryRef.current = merged.slice(usable);
      return pcmSamplesOf(new DataView(merged.buffer, 0, usable));
    },
  };
};
