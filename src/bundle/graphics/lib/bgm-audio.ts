import { bgmPcmStreamFormat } from '@/application/bgm-pcm-stream-format';
import type { BgmStatusDTO } from '@/application/bgm-playback-read-contract';
import type { ClientReplicantLike } from '@/application/replicant-subscription';
import {
  computeReconnectDelayMs,
  resolveBgmStreamUrl,
  shouldConnectBgmStream,
} from '@/bundle/graphics/lib/bgm-connection';
import { createPcmFrameAssembler } from '@/bundle/graphics/lib/bgm-pcm';
import { BgmPlaybackChannels } from '@/bundle/graphics/lib/bgm-playback-channels';
import {
  BGM_PLAYBACK_PROCESSOR_NAME,
  sendBgmPlaybackMessage,
} from '@/bundle/graphics/lib/bgm-playback-worklet-contract';
import bgmWorkletProcessorUrl from '@/bundle/graphics/lib/bgm-worklet-processor?worker&url';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';

// 待機画面専用の BGM 音声再生モジュール。bgmStatus Replicant を購読し、配信条件
// (configured && streamPort > 0)が成立している間だけ PCM 配信 WebSocket
// (https 配信は wss://{host}/bgm-pcm・http 配信は ws://{hostname}:{streamPort})へ
// 接続して AudioWorklet で再生する(接続先の分岐は resolveBgmStreamUrl 参照)。
//
// 音声の出口は待機画面のみ: 本モジュールを import してよいのは waiting エントリだけで、
// 単走・並走・dashboard には音声経路を作らない(「待機のときだけ鳴る」の成立機構。
// src/test/integration/bgm-audio-isolation.test.ts が静的に検証する)。
//
// OBS ブラウザソースは autoplay 許可相当で動作するため、ユーザー操作なしで
// AudioContext を開始できる。失敗はすべて握って console.warn に留め、graphics の表示
// (スケジュール・時刻)へは一切影響させない。

// サーバ(pcm-relay)の配信フォーマット s16le / 44100Hz / 2ch に合わせる。
const BGM_SAMPLE_RATE = bgmPcmStreamFormat.sampleRate;

export const startBgmAudio = (
  bgmStatus: ClientReplicantLike<BgmStatusDTO>,
): void => {
  // 現在「接続しているべき」ポート。null は接続不要(未設定・配信停止)を表す。
  const desiredPortRef: MutableRef<number | null> = { current: null };
  const socketRef: MutableRef<WebSocket | undefined> = { current: undefined };
  const retryTimerRef: MutableRef<ReturnType<typeof setTimeout> | undefined> = {
    current: undefined,
  };
  // 連続失敗回数(バックオフ指数)。接続成功と接続先変更でリセットする。
  const attemptRef: MutableRef<number> = { current: 0 };
  const pipelineRef: MutableRef<Promise<AudioWorkletNode> | undefined> = {
    current: undefined,
  };
  const nodeRef: MutableRef<AudioWorkletNode | undefined> = {
    current: undefined,
  };

  // AudioContext + AudioWorkletNode は初回接続時に 1 度だけ構築し、以後使い回す
  // (切断・再接続のたびに worklet を作り直さない。バッファ破棄は 'reset' メッセージで行う)。
  const ensurePipeline = (): Promise<AudioWorkletNode> => {
    const existing = pipelineRef.current;
    if (existing !== undefined) return existing;
    const created = (async (): Promise<AudioWorkletNode> => {
      const context = new AudioContext({ sampleRate: BGM_SAMPLE_RATE });
      await context.audioWorklet.addModule(bgmWorkletProcessorUrl);
      const node = new AudioWorkletNode(context, BGM_PLAYBACK_PROCESSOR_NAME, {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [BgmPlaybackChannels.channelCount],
      });
      node.connect(context.destination);
      // suspended で生成された場合に備えて resume を試みる(拒否されても無音になるだけで、
      // 表示へは影響させない)。
      await context.resume().catch(() => undefined);
      // eslint-disable-next-line functional/immutable-data -- 内部状態: 構築済み node の参照保持
      nodeRef.current = node;
      return node;
    })();
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 構築中 Promise の参照保持(多重構築防止)
    pipelineRef.current = created;
    return created;
  };

  const scheduleReconnect = (port: number): void => {
    if (desiredPortRef.current !== port) return;
    const delay = computeReconnectDelayMs(attemptRef.current);
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 連続失敗回数の加算
    attemptRef.current = attemptRef.current + 1;
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 再接続タイマーの保持
    retryTimerRef.current = setTimeout(() => {
      // eslint-disable-next-line functional/immutable-data -- 内部状態: 発火済みタイマーの解除
      retryTimerRef.current = undefined;
      if (desiredPortRef.current === port) {
        connect(port);
      }
    }, delay);
  };

  const connect = (port: number): void => {
    // WS チャンクはフレーム(4 バイト)境界に整列しない任意長断片のため、接続 1 本ごとの
    // アキュムレータで端数を持ち越しながらフレーム境界で切り出す(bgm-pcm.ts 参照)。
    const assembler = createPcmFrameAssembler();
    const socket = new WebSocket(resolveBgmStreamUrl(location, port));
    // eslint-disable-next-line functional/immutable-data -- WebSocket API の設定書込(外部 API 境界)
    socket.binaryType = 'arraybuffer';
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 活性 socket の参照保持
    socketRef.current = socket;
    socket.addEventListener('open', (): void => {
      // teardown 済みの旧 socket からの遅延イベントは無視する(参照一致で活性を判定)。
      if (socketRef.current !== socket) return;
      // eslint-disable-next-line functional/immutable-data -- 内部状態: 接続成功でバックオフをリセット
      attemptRef.current = 0;
      // 接続(再接続)直後は worklet 側の蓄積を破棄して prebuffer からやり直す(live edge 追随)。
      ensurePipeline()
        .then((node) => {
          sendBgmPlaybackMessage(node.port, 'reset');
        })
        .catch((cause: unknown) => {
          console.warn('bgm-audio: 音声パイプラインの構築に失敗しました', cause);
        });
    });
    socket.addEventListener('message', (event: MessageEvent): void => {
      if (socketRef.current !== socket) return;
      const data: unknown = event.data;
      if (!(data instanceof ArrayBuffer)) return;
      // フレーム整列の持ち越しはバイトストリームの連続性が前提のため、届いたチャンクは
      // 破棄する場合でも必ずアキュムレータへ通す(通さず捨てると以後の解釈がずれる)。
      const samples = assembler.feed(data);
      const node = nodeRef.current;
      // パイプライン準備完了前は変換済みサンプルを捨てる(接続直後の過渡期のみ。
      // 破棄しても prebuffer ゲートが再生開始を遅らせるだけで音は破綻しない)。
      if (node === undefined || samples.length === 0) return;
      // 転送(ゼロコピー)で worklet スレッドへ渡す。
      sendBgmPlaybackMessage(node.port, samples);
    });
    socket.addEventListener('close', (): void => {
      if (socketRef.current !== socket) return;
      // eslint-disable-next-line functional/immutable-data -- 内部状態: 切断した socket の参照解除
      socketRef.current = undefined;
      // 切断中は無音(worklet が underrun 無音を出し続ける)。指数バックオフで再接続する。
      scheduleReconnect(port);
    });
    // error は直後に必ず close が発火するため、再接続処理は close 側へ一元化する。
  };

  const teardown = (): void => {
    if (retryTimerRef.current !== undefined) {
      clearTimeout(retryTimerRef.current);
      // eslint-disable-next-line functional/immutable-data -- 内部状態: 再接続タイマーの解除
      retryTimerRef.current = undefined;
    }
    // eslint-disable-next-line functional/immutable-data -- 内部状態: バックオフのリセット
    attemptRef.current = 0;
    const socket = socketRef.current;
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 活性 socket の参照解除
    socketRef.current = undefined;
    socket?.close();
  };

  const apply = (status: BgmStatusDTO | undefined): void => {
    const port =
      status !== undefined && shouldConnectBgmStream(status)
        ? status.streamPort
        : null;
    if (port === desiredPortRef.current) return;
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 接続先ポートの更新
    desiredPortRef.current = port;
    teardown();
    if (port !== null) {
      connect(port);
    }
  };

  bgmStatus.on('change', apply);
  apply(bgmStatus.value);
};
