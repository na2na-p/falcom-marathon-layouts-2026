// 待機画面 BGM の PCM 中継。FIFO(go-librespot が raw PCM を書く named pipe)を実時間ペースで読み、
// 専用 WebSocket サーバへバイナリ(s16le チャンク)をブロードキャストする。
//
// 固定チャンク方式では tick のずれが累積するため、経過時間から期待累計を計算する。
//
// fd(FIFO)と ws(WebSocketServer)は薄い adapter(FifoPcmReader / WsPcmServer)へ隔離し、
// ペーシング(PcmRelayPacer)と backpressure 付きブロードキャスト(PcmBroadcaster)は
// 注入 port だけに依存して単体テストできる。

import { spawnSync } from 'node:child_process';
import { closeSync, constants, existsSync, openSync, readSync } from 'node:fs';

import { WebSocketServer } from 'ws';

import { bgmPcmBytesPerSecond, bgmPcmFrameBytes } from '@/application/bgm-pcm-stream-format';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { isolateAppMetrics, type AppMetrics } from '@/infrastructure/metrics/app-metrics';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';

// s16le / 44100Hz / 2ch インターリーブドの実時間レート(2 * 2 * 44100)。
const RATE_BYTES_PER_SEC = bgmPcmBytesPerSecond;

// 1 tick で読む上限(=OS のパイプバッファ容量 64 KiB)。長時間 stall 後でもこれ以上は
// パイプに滞留し得ないため、確保サイズをこの上限で頭打ちにする。
const MAX_READ_BYTES = 65_536;

// 遅い client の切断閾値(1 秒ぶん)。送信バッファがこれを超えた client は無限バッファ蓄積を防ぐため切断する。
const MAX_BUFFERED_BYTES = RATE_BYTES_PER_SEC;

const DEFAULT_TICK_MS = 20;

// ── PCM 読取 port(FIFO adapter が実装) ──────────────────────────────
type PcmReader = {
  // 最大 maxBytes まで読む。返り値の意味は 3 通り:
  //   - 非空 Buffer: 読めたデータ(長さ 1..maxBytes)。
  //   - 空 Buffer: EAGAIN(writer は生存だが今このタイミングでデータ無し)。carry は保持すべき状態。
  //   - null: read が 0 を返した(writer 未接続 / 切断済み=EOF)。writer セッション境界のため位相リセット対象。
  // O_NONBLOCK では「データ無し・writer 生存」は EAGAIN になるため、null(read 0)は writer 不在を意味し、
  // ストリーム途中では発生しない(=毎回リセットしても無害)。
  readonly read: (maxBytes: number) => Buffer | null;
  // fd を開き直す(read が回復不能エラーを投げたときにペーサが呼ぶ)。
  readonly reopen: () => void;
  // fd を解放する。
  readonly close: () => void;
};

// ── ブロードキャスト先 client port(ws adapter が実装) ────────────────
type PcmClient = {
  readonly send: (chunk: Buffer) => void;
  readonly bufferedAmount: () => number;
  readonly terminate: () => void;
};

// ── backpressure 付きブロードキャスタ(client 登録簿) ─────────────────
type PcmBroadcaster = {
  readonly add: (client: PcmClient) => void;
  readonly remove: (client: PcmClient) => void;
  readonly broadcast: (chunk: Buffer) => void;
  readonly clientCount: () => number;
  readonly close: () => void;
};

type PcmBroadcasterDeps = {
  readonly logger?: { readonly warn: (message: string) => void };
};

const createPcmBroadcaster = (
  deps: PcmBroadcasterDeps = {},
): PcmBroadcaster => {
  const maxBuffered = MAX_BUFFERED_BYTES;
  const clientsRef: MutableRef<readonly PcmClient[]> = { current: [] };

  return {
    add: (client): void => {
      // eslint-disable-next-line functional/immutable-data -- 内部状態: client 登録(非破壊更新)
      clientsRef.current = [...clientsRef.current, client];
    },
    remove: (client): void => {
      // eslint-disable-next-line functional/immutable-data -- 内部状態: client 解除(非破壊 filter)
      clientsRef.current = clientsRef.current.filter((c) => c !== client);
    },
    broadcast: (chunk): void => {
      // 送信バッファが閾値超過の client は切断し、それ以外へ送る。切断分は登録簿から除く。
      const survivors = clientsRef.current.filter((client) => {
        if (client.bufferedAmount() > maxBuffered) {
          deps.logger?.warn(
            'pcm-relay: 送信が追いつかない client を切断しました(バッファ超過)',
          );
          client.terminate();
          return false;
        }
        client.send(chunk);
        return true;
      });
      // eslint-disable-next-line functional/immutable-data -- 内部状態: 生存 client のみ残す(非破壊更新)
      clientsRef.current = survivors;
    },
    clientCount: (): number => clientsRef.current.length,
    close: (): void => {
      clientsRef.current.forEach((client) => {
        client.terminate();
      });
      // eslint-disable-next-line functional/immutable-data -- 内部状態: 全 client 解除
      clientsRef.current = [];
    },
  };
};

// ── 実時間ペーサ ───────────────────────────────────────────────
type PcmRelayPacerLogger = { readonly warn: (message: string) => void };

type PcmRelayPacerDeps = ErrorReportingDeps & {
  readonly metrics: AppMetrics;
  readonly reader: PcmReader;
  readonly broadcaster: Pick<PcmBroadcaster, 'broadcast'>;
  // 単調増加のミリ秒時計(既定 Date.now・テストは注入)。
  readonly now: () => number;
  readonly setInterval: (
    callback: () => void,
    ms: number,
  ) => ReturnType<typeof setInterval>;
  readonly clearInterval: (handle: ReturnType<typeof setInterval>) => void;
  readonly logger?: PcmRelayPacerLogger;
};

type PcmRelayPacer = Disposable & {
  readonly start: () => void;
  readonly stop: () => void;
};

// s16le / 2ch の 1 フレーム = 4 バイト。
const FRAME_BYTES = bgmPcmFrameBytes;

// フレーム整列器。FIFO から読んだ任意長(ペーシング差分 read + partial read で奇数長・フレーム
// 非整列が常態)のバイト列を、常に 4 バイト境界で切り出して配信するための carry(0〜3 バイトの
// 持ち越し)を保持する。これにより「配信済み累計が常にフレーム倍数」となり、途中参加した
// クライアントも必ずフレーム境界から受信を開始できる(受信開始点ずれ=大音量ノイズ / L・R 反転の防止)。
// carry は配信側の整形であって読み取りクロック(totalRead)には影響させない。
type PcmFrameAligner = {
  // chunk を carry と結合し 4 の倍数分だけ返す(余り 0〜3 バイトは次回へ持ち越し)。返り値は常に 4 の倍数長。
  readonly align: (chunk: Buffer) => Buffer;
};

const createPcmFrameAligner = (): PcmFrameAligner => {
  const carryRef: MutableRef<Buffer> = { current: Buffer.alloc(0) };
  return {
    align: (chunk): Buffer => {
      const combined =
        carryRef.current.length === 0
          ? chunk
          : Buffer.concat([carryRef.current, chunk]);
      const alignedLen = combined.length - (combined.length % FRAME_BYTES);
      // eslint-disable-next-line functional/immutable-data -- 内部状態: 端数(0〜3 バイト)を次回へ持ち越す(大きい buffer を保持しないよう複製)
      carryRef.current = Buffer.from(combined.subarray(alignedLen));
      return combined.subarray(0, alignedLen);
    },
  };
};

const createPcmRelayPacer = (
  deps: PcmRelayPacerDeps,
): PcmRelayPacer => {
  const metrics = isolateAppMetrics(deps.metrics);
  const tickMs = DEFAULT_TICK_MS;
  const startMsRef: MutableRef<number | undefined> = { current: undefined };
  const totalReadRef: MutableRef<number> = { current: 0 };
  const handleRef: MutableRef<ReturnType<typeof setInterval> | undefined> = {
    current: undefined,
  };
  // 配信整形用の carry を持つ整列器。start ごとに作り直す(新セッションで carry を持ち越さない)。
  const alignerRef: MutableRef<PcmFrameAligner> = {
    current: createPcmFrameAligner(),
  };

  const tick = (): void => {
    if (startMsRef.current === undefined) return;
    // 経過実時間から期待累計バイト数を算出し、実読了累計との差分だけ読む(wall-clock ロック)。
    const elapsedMs = deps.now() - startMsRef.current;
    const expected = Math.round((elapsedMs / 1000) * RATE_BYTES_PER_SEC);
    const want = Math.min(expected - totalReadRef.current, MAX_READ_BYTES);
    if (want <= 0) return;
    try {
      const chunk = deps.reader.read(want);
      if (chunk === null) {
        // read 0 = writer 未接続 / 切断済み(writer セッション境界)。carry を捨てて aligner を作り直し、
        // 次の writer セッション先頭(=真のフレーム境界)へ位相を再アンカーする。旧 writer 残留バイトの
        // 端数(長さ % 4 != 0)を新 writer ストリームへ持ち越すと全配信が位相ずれ(偶数=L/R 反転・
        // 奇数=爆音ノイズ)になる欠陥を断つ。EAGAIN(空 Buffer・writer 生存)では carry を保持するため、
        // ストリーム途中の carry を誤って捨てない。
        // eslint-disable-next-line functional/immutable-data -- 内部状態: writer 境界での位相リセット(carry 破棄)
        alignerRef.current = createPcmFrameAligner();
        // ペーシング負債の再アンカーも行う(下の EAGAIN と同じクランプ・位相リセットとは独立)。
        // eslint-disable-next-line functional/immutable-data -- 内部状態: 累計の再アンカー(負債上限クランプ)
        totalReadRef.current = Math.max(
          totalReadRef.current,
          expected - MAX_READ_BYTES,
        );
      } else if (chunk.length > 0) {
        // 読み取りクロックは FIFO 実バイト数基準(carry の影響を受けない・再アンカーと整合)。
        // eslint-disable-next-line functional/immutable-data -- 内部状態: 実読了累計の加算
        totalReadRef.current = totalReadRef.current + chunk.length;
        // フレーム境界(4 バイト)で切り出して配信する。端数は次 tick へ持ち越す。
        // client 0 でも broadcast は呼ぶ(broadcaster 側が no-op)。クロック供給の責務を絶やさない。
        const aligned = alignerRef.current.align(chunk);
        if (aligned.length > 0) {
          deps.broadcaster.broadcast(aligned);
          metrics.recordPcmBytes(aligned.length);
        }
      } else {
        // EAGAIN(空 Buffer・writer 生存でデータ無し)では負債を蓄積しない。累計を expected−64KiB へ
        // 再アンカーし、追い上げを最大 64KiB(≈0.37 秒分=パイプ容量)に制限する。これをしないと
        // pause 明けの resume で溜まった負債を burst 読み(≈18 倍速)で返済し、送信バッファ閾値超過→
        // 全 client 切断を招く。直後にパイプへ溜まった分を素早く回収する余裕は 64KiB 残す。
        // carry は保持する(ストリーム途中のため位相は維持)。
        // eslint-disable-next-line functional/immutable-data -- 内部状態: 累計の再アンカー(負債上限クランプ)
        totalReadRef.current = Math.max(
          totalReadRef.current,
          expected - MAX_READ_BYTES,
        );
      }
    } catch (cause) {
      reportSafely(deps.errorReporter, cause, 'pcm-relay');
      const message = cause instanceof Error ? cause.message : String(cause);
      deps.logger?.warn(`pcm-relay: 読取エラー、fd を開き直します ${message}`);
      deps.reader.reopen();
    }
  };

  const stop = (): void => {
    if (handleRef.current === undefined) return;
    deps.clearInterval(handleRef.current);
    // eslint-disable-next-line functional/immutable-data -- 内部状態: interval ハンドル解除
    handleRef.current = undefined;
  };

  return {
    start: (): void => {
      if (handleRef.current !== undefined) return;
      // eslint-disable-next-line functional/immutable-data -- 内部状態: 開始実時刻の記録
      startMsRef.current = deps.now();
      // eslint-disable-next-line functional/immutable-data -- 内部状態: 実読了累計の初期化
      totalReadRef.current = 0;
      // eslint-disable-next-line functional/immutable-data -- 内部状態: 新セッションで carry を持ち越さない
      alignerRef.current = createPcmFrameAligner();
      // eslint-disable-next-line functional/immutable-data -- 内部状態: interval ハンドル保持
      handleRef.current = deps.setInterval(tick, tickMs);
    },
    stop,
    [Symbol.dispose]: stop,
  };
};

// ── FIFO reader adapter(fd 操作の薄いラッパ・単体テスト対象外) ──────────
const errorCode = (cause: unknown): string | undefined => {
  if (typeof cause !== 'object' || cause === null) return undefined;
  if (!('code' in cause)) return undefined;
  const entry = Object.entries(cause).find(([key]) => key === 'code');
  const value: unknown = entry?.[1];
  return typeof value === 'string' ? value : undefined;
};

type FifoPcmReaderDeps = ErrorReportingDeps & {
  readonly pipePath: string;
  readonly logger?: { readonly warn: (message: string) => void };
};

// FIFO を(無ければ mkfifo で作成してから)O_RDONLY|O_NONBLOCK で開いて保持する reader。
// writer(go-librespot)が未接続でも先に開いて待つ(writer の NONBLOCK open が ENXIO で失敗しないため)。
const createFifoPcmReader = (deps: FifoPcmReaderDeps): PcmReader => {
  const fdRef: MutableRef<number | undefined> = { current: undefined };
  const buffer = Buffer.allocUnsafe(MAX_READ_BYTES);

  const ensureFifo = (): void => {
    if (existsSync(deps.pipePath)) return;
    // named pipe の作成は spawnSync(mkfifo)で行う(Node 標準 API に mkfifo が無いため)。
    const result = spawnSync('mkfifo', [deps.pipePath]);
    if (result.status !== 0) {
      const stderr = result.stderr.toString();
      throw new Error(`mkfifo ${deps.pipePath} に失敗しました: ${stderr}`);
    }
  };

  const open = (): void => {
    ensureFifo();
    // eslint-disable-next-line functional/immutable-data -- 内部状態: fd 保持(O_RDONLY|O_NONBLOCK で writer 不在でも待つ)
    fdRef.current = openSync(
      deps.pipePath,
      constants.O_RDONLY | constants.O_NONBLOCK,
    );
  };

  const close = (): void => {
    if (fdRef.current === undefined) return;
    try {
      closeSync(fdRef.current);
    } catch (cause) {
      reportSafely(deps.errorReporter, cause, 'pcm-relay-close');
      // クローズ失敗は復旧不能なので握る(以後 fd は破棄する)。
    }
    // eslint-disable-next-line functional/immutable-data -- 内部状態: fd 参照解除
    fdRef.current = undefined;
  };

  open();

  return {
    read: (maxBytes): Buffer | null => {
      // fd 未確立は「読めない」だけでストリーム位相を壊す事象ではないため、空(EAGAIN 相当)を返す。
      if (fdRef.current === undefined) return Buffer.alloc(0);
      const size = Math.min(maxBytes, buffer.length);
      try {
        const bytesRead = readSync(fdRef.current, buffer, 0, size, null);
        // 0 は writer 未接続 / 切断済み(EOF)。null で「writer 不在」を通知し pacer に位相リセットさせる。
        // 再 open はしない(同一 fd で次 writer に追従できる)。
        if (bytesRead === 0) return null;
        // 読めた分だけを複製して返す(共有バッファの上書きから独立させる)。
        return Buffer.from(buffer.subarray(0, bytesRead));
      } catch (cause) {
        // EAGAIN は writer 生存でデータ未達。busy loop を避けるため空を返して次 tick に委ねる
        // (位相リセットはしない=carry を保持する)。
        if (errorCode(cause) === 'EAGAIN') return Buffer.alloc(0);
        // それ以外は回復不能エラー。ペーサへ委ねて reopen させる。
        throw cause instanceof Error ? cause : new Error(String(cause));
      }
    },
    reopen: (): void => {
      close();
      try {
        open();
      } catch (cause) {
        reportSafely(deps.errorReporter, cause, 'pcm-relay');
        const message = cause instanceof Error ? cause.message : String(cause);
        deps.logger?.warn(`pcm-relay: FIFO の再 open に失敗しました ${message}`);
      }
    },
    close,
  };
};

// ── WebSocket サーバ adapter(ws を隔離・接続 client を broadcaster へ登録) ──
type WsPcmServerDeps = ErrorReportingDeps & {
  readonly port: number;
  readonly broadcaster: Pick<PcmBroadcaster, 'add' | 'remove'>;
  readonly logger?: { readonly warn: (message: string) => void };
};

type WsPcmServer = {
  readonly close: () => void;
};

const createWsPcmServer = (deps: WsPcmServerDeps): WsPcmServer => {
  // 0.0.0.0 バインド(コンテナ内 graphics からの ws 接続を受ける)。
  const server = new WebSocketServer({ host: '0.0.0.0', port: deps.port });

  // WebSocketServer の 'error'(EADDRINUSE 等)は unhandled だと process 全体を落とす。
  // warn へ流して BGM のみ縮退させ、他機能(スケジュール・タイマー)を巻き込まない。
  server.on('error', (cause: unknown) => {
    reportSafely(deps.errorReporter, cause, 'pcm-websocket-server');
    const message = cause instanceof Error ? cause.message : String(cause);
    deps.logger?.warn(`pcm-relay: WebSocket サーバのエラー ${message}`);
  });

  server.on('connection', (socket) => {
    const client: PcmClient = {
      send: (chunk): void => {
        try {
          socket.send(chunk);
        } catch (cause) {
          reportSafely(deps.errorReporter, cause, 'pcm-relay');
          const message = cause instanceof Error ? cause.message : String(cause);
          deps.logger?.warn(`pcm-relay: client への送信に失敗しました ${message}`);
        }
      },
      bufferedAmount: (): number => socket.bufferedAmount,
      terminate: (): void => {
        socket.terminate();
      },
    };
    deps.broadcaster.add(client);
    socket.on('close', () => {
      deps.broadcaster.remove(client);
    });
    socket.on('error', () => {
      deps.broadcaster.remove(client);
    });
  });

  return {
    close: (): void => {
      server.close();
    },
  };
};

// ── 組み立て(FIFO reader + broadcaster + ws server + pacer) ─────────────
type PcmRelayDeps = ErrorReportingDeps & {
  readonly metrics: AppMetrics;
  readonly pipePath: string;
  readonly port: number;
  readonly logger?: { readonly warn: (message: string) => void };
};

type PcmRelay = Disposable & {
  readonly start: () => void;
  readonly stop: () => void;
};

export const createPcmRelay = (deps: PcmRelayDeps): PcmRelay => {
  const metrics = isolateAppMetrics(deps.metrics);
  const stateRef: MutableRef<
    | {
        readonly reader: PcmReader;
        readonly broadcaster: PcmBroadcaster;
        readonly server: WsPcmServer;
        readonly pacer: PcmRelayPacer;
      }
    | undefined
  > = { current: undefined };

  const stop = (): void => {
    const state = stateRef.current;
    if (state === undefined) return;
    state.pacer.stop();
    state.server.close();
    state.broadcaster.close();
    state.reader.close();
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 起動リソース参照解除
    stateRef.current = undefined;
  };

  return {
    start: (): void => {
      if (stateRef.current !== undefined) return;
      const broadcaster = createPcmBroadcaster({ ...(deps.logger === undefined ? {} : { logger: deps.logger }) });
      metrics.bindPcmClients(broadcaster.clientCount);
      // reader を先に確立してから ws サーバを開く(writer 接続の前提=reader 在席)。
      const reader = createFifoPcmReader({
        pipePath: deps.pipePath,
        errorReporter: deps.errorReporter,
        ...(deps.logger === undefined ? {} : { logger: deps.logger }),
      });
      const server = createWsPcmServer({
        port: deps.port,
        broadcaster,
        errorReporter: deps.errorReporter,
        ...(deps.logger === undefined ? {} : { logger: deps.logger }),
      });
      const pacer = createPcmRelayPacer({
        metrics,
        reader,
        broadcaster,
        now: Date.now,
        setInterval:
          ((cb: () => void, ms: number): ReturnType<typeof setInterval> =>
            setInterval(cb, ms)),
        clearInterval:
          ((handle: ReturnType<typeof setInterval>): void => {
            clearInterval(handle);
          }),
        errorReporter: deps.errorReporter,
        ...(deps.logger === undefined ? {} : { logger: deps.logger }),
      });
      // eslint-disable-next-line functional/immutable-data -- 内部状態: 起動リソース参照保持
      stateRef.current = { reader, broadcaster, server, pacer };
      pacer.start();
    },
    stop,
    [Symbol.dispose]: stop,
  };
};
