import { BgmPlaybackChannels } from '@/bundle/graphics/lib/bgm-playback-channels';
import {
  BGM_PLAYBACK_PROCESSOR_NAME,
  readBgmPlaybackMessage,
} from '@/bundle/graphics/lib/bgm-playback-worklet-contract';
import {
  BGM_PREBUFFER_SECONDS,
  BGM_RING_CAPACITY_SECONDS,
  createBgmRingBuffer,
} from '@/bundle/graphics/lib/bgm-ring-buffer';

// 待機画面 BGM の AudioWorklet processor。本ファイルは audioWorklet.addModule で
// AudioWorkletGlobalScope に読み込まれる(bgm-audio.ts が ?worker&url で URL を得る)。
// DOM / AudioContext は参照できないスコープのため、ロジックは単体テスト済みの
// createBgmRingBuffer へ委譲し、本クラスは「メッセージ受信 → バッファ書込」と
// 「process コールバック → バッファ読出」の橋渡しだけを担う。

// AudioWorkletGlobalScope のグローバル。lib.dom には無いため最小限をここで宣言する
// (@types/audioworklet を足すと DOM lib と重複衝突するため採らない)。
declare const sampleRate: number;
declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare const registerProcessor: (
  name: string,
  ctor: new () => AudioWorkletProcessor,
) => void;

class BgmPcmProcessor extends AudioWorkletProcessor {
  readonly #ring = createBgmRingBuffer({
    capacityFrames: Math.floor(sampleRate * BGM_RING_CAPACITY_SECONDS),
    prebufferFrames: Math.floor(sampleRate * BGM_PREBUFFER_SECONDS),
  });

  constructor() {
    super();
    // onmessage への代入(EventTarget の書換)を避けるため addEventListener + start() を使う。
    this.port.addEventListener('message', (event: MessageEvent): void => {
      const data = readBgmPlaybackMessage(event.data);
      if (data instanceof Float32Array) {
        this.#ring.write(data);
        return;
      }
      // 接続(再接続含む)直後はメインスレッドが 'reset' を送る。蓄積済みの古い音を捨てて
      // live edge に追随し、prebuffer ゲートを再武装する(過渡期のみの破棄)。
      if (data === 'reset') {
        this.#ring.reset();
      }
    });
    this.port.start();
  }

  process(
    _inputs: readonly (readonly Float32Array[])[],
    outputs: readonly (readonly Float32Array[])[],
  ): boolean {
    const output = outputs[0];
    const left = output?.[BgmPlaybackChannels.left];
    const right = output?.[BgmPlaybackChannels.right];
    if (left !== undefined && right !== undefined) {
      this.#ring.readFrames(left, right);
    }
    // 常に true を返して processor を生かし続ける(切断で供給が止まっても無音を出し続ける)。
    return true;
  }
}

registerProcessor(BGM_PLAYBACK_PROCESSOR_NAME, BgmPcmProcessor);
