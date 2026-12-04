import { BgmPlaybackChannels } from '@/bundle/graphics/lib/bgm-playback-channels';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';

// 待機画面 BGM 再生用のステレオ PCM リングバッファ(AudioContext / DOM 非依存)。
// AudioWorklet processor(bgm-worklet-processor.ts)が実体を持ち、本モジュールは
// 蓄積と読出の不変条件だけをカプセル化して単体テスト可能にする。
//
// 不変条件:
//   - 有界: 容量(capacityFrames)超過分は最古から破棄する(live edge 追随)。
//     定常ではサーバ側(pcm-relay)が実時間ペーシングするため発生せず、
//     接続・復帰直後の過渡期(蓄積済みの古い音)だけが対象になる。
//   - 再生開始ゲート: prebufferFrames(約 300ms 相当)蓄積するまでは無音を出す。
//     受信より消費が先行する音切れを防ぐため、接続直後は蓄積を待つ。
//   - underrun 無音: 再生中に蓄積が尽きても例外・ノイズを出さず無音で埋める。
//
// write の入力はインターリーブドステレオ(L, R, L, R, ...)の float32。内部保持は
// L/R 別々のリング(planar)にする。読出(readFrames)は実時間音声スレッドの process()
// 経路のため、サンプル単位のループではなく TypedArray.set の 2 分割一括コピーで
// 毎クオンタムの割当てをほぼゼロにする(デインターリーブのコストは write 側 =
// メッセージ受信ごとに 1 回へ寄せる)。

type BgmRingBufferConfig = {
  // 容量(ステレオフレーム数)。1 フレーム = L/R の 2 float。
  readonly capacityFrames: number;
  // 再生開始に必要な蓄積量(ステレオフレーム数)。
  readonly prebufferFrames: number;
};

type BgmRingBuffer = {
  readonly write: (samples: Float32Array) => void;
  readonly readFrames: (
    left: Float32Array,
    right: Float32Array,
  ) => void;
  // 蓄積を破棄し再生開始ゲートを再武装する(再接続直後の live edge 追随用)。
  readonly reset: () => void;
};

// リングバッファ容量(秒)。切断復帰の過渡期に受け止められる上限で、これを超えた分は
// 最古から破棄される。
export const BGM_RING_CAPACITY_SECONDS = 3;

// 接続直後の受信待ちによる音切れを防ぐため、300ms 分の蓄積を待つ。
export const BGM_PREBUFFER_SECONDS = 0.3;

export const createBgmRingBuffer = (
  config: BgmRingBufferConfig,
): BgmRingBuffer => {
  const capacityFrames = config.capacityFrames;
  const ringL = new Float32Array(capacityFrames);
  const ringR = new Float32Array(capacityFrames);
  // 添字・蓄積はフレーム単位で持つ。
  const readIdxRef: MutableRef<number> = { current: 0 };
  const writeIdxRef: MutableRef<number> = { current: 0 };
  const storedRef: MutableRef<number> = { current: 0 };
  const startedRef: MutableRef<boolean> = { current: false };

  const write = (samples: Float32Array): void => {
    // 端数サンプル(フレーム未満)は入力契約上来ないが防御的に切り捨てる。
    const frames = Math.floor(samples.length / BgmPlaybackChannels.channelCount);
    // 1 チャンクが容量そのものを超える場合は新しい側だけを残す(古い側は聴かせようがない)。
    const incoming = Math.min(frames, capacityFrames);
    const skippedFrames = frames - incoming;
    const overflow = storedRef.current + incoming - capacityFrames;
    if (overflow > 0) {
      // eslint-disable-next-line functional/immutable-data -- 音声リングバッファ内部状態: 最古破棄(live edge 追随)
      readIdxRef.current = (readIdxRef.current + overflow) % capacityFrames;
      // eslint-disable-next-line functional/immutable-data -- 音声リングバッファ内部状態: 破棄分の蓄積減算
      storedRef.current = storedRef.current - overflow;
    }
    const base = writeIdxRef.current;
    // インターリーブド入力を L/R の planar リングへ振り分ける(メッセージ受信ごとに 1 回)。
    samples.subarray(skippedFrames * BgmPlaybackChannels.channelCount).forEach((value, offset) => {
      const frame = (base + BgmPlaybackChannels.frameAt(offset)) % capacityFrames;
      if (BgmPlaybackChannels.channelAt(offset) === BgmPlaybackChannels.left) {
        // eslint-disable-next-line functional/immutable-data -- 音声リングバッファ内部状態: PCM 書込(IO 境界)
        ringL[frame] = value;
      } else {
        // eslint-disable-next-line functional/immutable-data -- 音声リングバッファ内部状態: PCM 書込(IO 境界)
        ringR[frame] = value;
      }
    });
    // eslint-disable-next-line functional/immutable-data -- 音声リングバッファ内部状態: 書込位置の前進
    writeIdxRef.current = (base + incoming) % capacityFrames;
    // eslint-disable-next-line functional/immutable-data -- 音声リングバッファ内部状態: 蓄積加算
    storedRef.current = storedRef.current + incoming;
  };

  const readFrames = (
    left: Float32Array,
    right: Float32Array,
  ): void => {
    if (!startedRef.current && storedRef.current >= config.prebufferFrames) {
      // eslint-disable-next-line functional/immutable-data -- 音声リングバッファ内部状態: 再生開始ゲート通過
      startedRef.current = true;
    }
    if (!startedRef.current) {
      // eslint-disable-next-line no-restricted-syntax -- 音声出力バッファへの無音埋め(実時間経路・割当て回避)
      left.fill(0);
      // eslint-disable-next-line no-restricted-syntax -- 音声出力バッファへの無音埋め(実時間経路・割当て回避)
      right.fill(0);
      return;
    }
    const frames = Math.min(left.length, right.length);
    const playFrames = Math.min(frames, storedRef.current);
    // リング終端をまたぐ場合に備えた 2 分割の一括コピー(サンプル単位ループを避ける)。
    const start = readIdxRef.current;
    const firstLen = Math.min(playFrames, capacityFrames - start);
    const secondLen = playFrames - firstLen;
    left.set(ringL.subarray(start, start + firstLen), 0);
    right.set(ringR.subarray(start, start + firstLen), 0);
    if (secondLen > 0) {
      left.set(ringL.subarray(0, secondLen), firstLen);
      right.set(ringR.subarray(0, secondLen), firstLen);
    }
    // 蓄積が尽きた残りは無音で埋める(underrun でも例外・ノイズを出さない)。
    // eslint-disable-next-line no-restricted-syntax -- 音声出力バッファへの無音埋め(実時間経路・割当て回避)
    left.fill(0, playFrames);
    // eslint-disable-next-line no-restricted-syntax -- 音声出力バッファへの無音埋め(実時間経路・割当て回避)
    right.fill(0, playFrames);
    // eslint-disable-next-line functional/immutable-data -- 音声リングバッファ内部状態: 読出位置の前進
    readIdxRef.current = (start + playFrames) % capacityFrames;
    // eslint-disable-next-line functional/immutable-data -- 音声リングバッファ内部状態: 蓄積減算
    storedRef.current = storedRef.current - playFrames;
  };

  const reset = (): void => {
    // eslint-disable-next-line functional/immutable-data -- 音声リングバッファ内部状態: 読出位置の初期化
    readIdxRef.current = 0;
    // eslint-disable-next-line functional/immutable-data -- 音声リングバッファ内部状態: 書込位置の初期化
    writeIdxRef.current = 0;
    // eslint-disable-next-line functional/immutable-data -- 音声リングバッファ内部状態: 蓄積破棄
    storedRef.current = 0;
    // eslint-disable-next-line functional/immutable-data -- 音声リングバッファ内部状態: 再生開始ゲート再武装
    startedRef.current = false;
  };

  return {
    write,
    readFrames,
    reset,
  };
};
