import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';

import { Registry } from '@prometheus-io/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';

import { createPcmRelay } from '@/infrastructure/bgm/pcm-relay';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { createAppMetrics, NOOP_APP_METRICS } from '@/infrastructure/metrics/app-metrics';

const io = vi.hoisted(() => ({
  read: vi.fn<(fd: number, buffer: Buffer, offset: number, length: number, position: null) => number>(),
}));
vi.mock('node:fs', async (importOriginal) => ({
  ...await importOriginal<typeof fs>(),
  readSync: io.read, existsSync: vi.fn(), openSync: vi.fn(), closeSync: vi.fn(),
}));
vi.mock('ws', () => ({
  WebSocketServer: vi.fn(function () {
    return Object.assign(new EventEmitter(), { close: vi.fn() });
  }),
}));

const queueReads = (...chunks: readonly (Buffer | Readonly<Error> | null)[]): void => {
  chunks.forEach((chunk) => {
    io.read.mockImplementationOnce((_fd, buffer) => {
      if (chunk === null) return 0;
      if (chunk instanceof Buffer) return chunk.copy(buffer);
      throw chunk instanceof Error ? chunk : new Error('読取結果が不正です');
    });
  });
};

const makeSocket = (bufferedAmount = 0): EventEmitter & {
  readonly bufferedAmount: number;
  readonly send: ReturnType<typeof vi.fn<(chunk: Buffer) => void>>;
  readonly terminate: ReturnType<typeof vi.fn<() => void>>;
} => Object.assign(new EventEmitter(), {
  bufferedAmount, send: vi.fn<(chunk: Buffer) => void>(), terminate: vi.fn<() => void>(),
});

const server = (): {
  readonly emit: (event: string, ...args: readonly unknown[]) => boolean;
  readonly close: () => void;
} => {
  const result = vi.mocked(WebSocketServer).mock.results.at(-1);
  if (result?.type !== 'return') throw new Error('サーバがありません');
  return result.value;
};

const makeRelay = (overrides: Partial<Parameters<typeof createPcmRelay>[0]> = {}):
ReturnType<typeof createPcmRelay> => createPcmRelay({
  pipePath: '/pipe/bgm.pcm', port: 9091,
  errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS, ...overrides,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  vi.mocked(fs.existsSync).mockReturnValue(true);
  vi.mocked(fs.openSync).mockReturnValue(42);
  vi.mocked(fs.closeSync).mockReturnValue(undefined);
  io.read.mockImplementation((_fd, buffer, _offset, length) => {
    if (!(buffer instanceof Buffer) || typeof length !== 'number') throw new Error('読取長がありません');
    return Buffer.alloc(length).copy(buffer);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('PCM 中継の本番境界', () => {
  it.each([false, true])('接続の有無(%s)にかかわらず経過実時間のレートで読み続ける', (connected) => {
    using relay = makeRelay();
    relay.start();
    const socket = makeSocket();
    if (connected) server().emit('connection', socket);
    vi.advanceTimersByTime(1000);
    expect(io.read.mock.calls.reduce((sum, call) => sum + call[3], 0)).toBe(176_400);
    if (connected) expect(Buffer.concat(socket.send.mock.calls.map(([chunk]) => chunk))).toHaveLength(176_400);
  });

  it.each(['EAGAIN', 'EOF'])('長い無データ期間(%s)の後の追い上げを64KiBに抑える', (kind) => {
    using relay = makeRelay();
    relay.start();
    if (kind === 'EOF') queueReads(null);
    else queueReads(Object.assign(new Error('待機中'), { code: 'EAGAIN' }));
    vi.setSystemTime(9980);
    vi.advanceTimersByTime(20);
    io.read.mockClear();
    vi.advanceTimersByTime(60);
    const sizes = io.read.mock.calls.map((call) => call[3]);
    expect(sizes).toHaveLength(3);
    expect(sizes[0]).toBeLessThanOrEqual(65_536);
    expect(sizes[1]).toBeLessThan(65_536);
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBeLessThanOrEqual(65_536 + 3 * 3528 + 100);
  });

  it('tick 間隔が不規則でも読み出し累計は実時間の期待累計へ一致する', () => {
    using relay = makeRelay();
    relay.start();
    [23, 41, 78, 95, 130, 152, 199].forEach((time) => {
      vi.setSystemTime(time - 20);
      vi.advanceTimersByTime(20);
    });
    expect(io.read.mock.calls.reduce((sum, call) => sum + call[3], 0))
      .toBe(Math.round(0.199 * 176_400));
  });

  it('writer セッション境界で旧端数を捨て、新 writer の先頭から整列する', () => {
    queueReads(Buffer.from([170, 170, 170, 170, 170, 170]), null, Buffer.from([0, 1, 2, 3, 4, 5, 6, 7]));
    using relay = makeRelay();
    relay.start();
    const socket = makeSocket();
    server().emit('connection', socket);
    vi.advanceTimersByTime(60);
    expect(socket.send.mock.calls).toEqual([
      [Buffer.from([170, 170, 170, 170])], [Buffer.from([0, 1, 2, 3, 4, 5, 6, 7])],
    ]);
  });

  it('未配信の端数を残したまま EAGAIN になっても、端数を保持して続きと繋げる', () => {
    queueReads(
      Buffer.from([1, 2, 3, 4, 5, 6]),
      Object.assign(new Error('待機中'), { code: 'EAGAIN' }),
      Buffer.from([7, 8, 9, 10, 11, 12]),
    );
    using relay = makeRelay();
    relay.start();
    const socket = makeSocket();
    server().emit('connection', socket);
    vi.advanceTimersByTime(60);
    expect(socket.send.mock.calls).toEqual([
      [Buffer.from([1, 2, 3, 4])], [Buffer.from([5, 6, 7, 8, 9, 10, 11, 12])],
    ]);
  });

  it('奇数長 read と EAGAIN を跨いでもフレーム単位で欠落・重複なく送り、途中参加も整列する', () => {
    queueReads(
      Buffer.from([0, 1, 2]), Buffer.from([3]),
      Object.assign(new Error('待機中'), { code: 'EAGAIN' }),
      Buffer.from([4, 5, 6, 7, 8]), Buffer.from([9, 10, 11]),
    );
    using relay = makeRelay();
    relay.start();
    const first = makeSocket();
    server().emit('connection', first);
    vi.advanceTimersByTime(20);
    expect(first.send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20);
    const joined = makeSocket();
    server().emit('connection', joined);
    vi.advanceTimersByTime(60);
    expect(first.send.mock.calls).toEqual([
      [Buffer.from([0, 1, 2, 3])], [Buffer.from([4, 5, 6, 7])], [Buffer.from([8, 9, 10, 11])],
    ]);
    expect(joined.send.mock.calls).toEqual([
      [Buffer.from([4, 5, 6, 7])], [Buffer.from([8, 9, 10, 11])],
    ]);
  });

  it('回復不能な読取エラーを通知して FIFO を開き直し、次の tick で配信を続ける', () => {
    const cause = new Error('回復不能');
    queueReads(cause, Buffer.from([1, 2, 3, 4]));
    const report = vi.fn();
    using relay = makeRelay({ errorReporter: { report } });
    relay.start();
    const socket = makeSocket();
    server().emit('connection', socket);
    vi.advanceTimersByTime(40);
    expect(report).toHaveBeenCalledExactlyOnceWith(cause, 'pcm-relay');
    expect(fs.openSync).toHaveBeenCalledTimes(2);
    expect(fs.closeSync).toHaveBeenCalledWith(42);
    expect(socket.send).toHaveBeenCalledExactlyOnceWith(Buffer.from([1, 2, 3, 4]));
  });

  it('閾値超過の接続を切断し、閾値以下の接続だけに送る', () => {
    const warn = vi.fn();
    using relay = makeRelay({ logger: { warn } });
    relay.start();
    const slow = makeSocket(176_401);
    const fast = makeSocket(176_400);
    server().emit('connection', slow);
    server().emit('connection', fast);
    vi.advanceTimersByTime(40);
    expect(slow.terminate).toHaveBeenCalledTimes(1);
    expect(slow.send).not.toHaveBeenCalled();
    expect(fast.send).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('停止時は全接続を切断しサーバと FIFO を閉じ、以後は読み取らない', () => {
    using relay = makeRelay();
    relay.start();
    const clients = [makeSocket(), makeSocket()];
    clients.forEach((socket) => server().emit('connection', socket));
    const transport = server();
    relay.stop();
    vi.advanceTimersByTime(40);
    clients.forEach((socket) => { expect(socket.terminate).toHaveBeenCalledTimes(1); });
    expect(transport.close).toHaveBeenCalledTimes(1);
    expect(fs.closeSync).toHaveBeenCalledExactlyOnceWith(42);
    expect(fs.readSync).not.toHaveBeenCalled();
  });

  it('サーバエラーと送信エラーを通知し、他の接続へ配信を続ける', () => {
    const report = vi.fn();
    const warn = vi.fn();
    using relay = makeRelay({ errorReporter: { report }, logger: { warn } });
    relay.start();
    const failed = makeSocket();
    const healthy = makeSocket();
    const sendError = new Error('送信失敗');
    const serverError = new Error('受付失敗');
    failed.send.mockImplementation(() => { throw sendError; });
    server().emit('connection', failed);
    server().emit('connection', healthy);
    server().emit('error', serverError);
    vi.advanceTimersByTime(20);
    expect(report.mock.calls).toEqual([[serverError, 'pcm-websocket-server'], [sendError, 'pcm-relay']]);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(healthy.send).toHaveBeenCalledTimes(1);
  });

  it('PCM 配信バイトと接続の受付・close・error・切断をメトリクスへ反映する', async () => {
    const registry = new Registry();
    using metrics = createAppMetrics(registry, {
      schedule: () => [], timer: () => 'notStarted', spotify: () => undefined,
    });
    metrics.configureBgm({
      playlistUri: 'spotify:playlist:p', apiBaseUrl: 'http://player',
      status: () => ({ connected: true, playbackState: 'playing' }), modes: () => undefined,
    });
    using relay = makeRelay({ metrics });
    relay.start();
    const connected = [makeSocket(), makeSocket(), makeSocket(176_401)];
    connected.forEach((socket) => server().emit('connection', socket));
    expect(await registry.metrics()).toContain('falcom_marathon_bgm_pcm_relay_clients 3');
    queueReads(Buffer.alloc(8));
    vi.advanceTimersByTime(20);
    expect(await registry.metrics()).toContain('falcom_marathon_bgm_pcm_relayed_bytes_total 8');
    expect(await registry.metrics()).toContain('falcom_marathon_bgm_pcm_relay_clients 2');
    connected[0]?.emit('close');
    connected[1]?.emit('error', new Error('切断'));
    expect(await registry.metrics()).toContain('falcom_marathon_bgm_pcm_relay_clients 0');
    vi.advanceTimersByTime(20);
    expect(connected[0]?.send).toHaveBeenCalledTimes(1);
    expect(connected[1]?.send).toHaveBeenCalledTimes(1);
    server().emit('connection', makeSocket());
    relay.stop();
    expect(await registry.metrics()).toContain('falcom_marathon_bgm_pcm_relay_clients 0');
  });

  it('recorder が例外を投げても PCM を送り FIFO を開き直さない', () => {
    const fail = (): never => { throw new Error('計測失敗'); };
    using relay = makeRelay({ metrics: { ...NOOP_APP_METRICS, recordPcmBytes: fail, bindPcmClients: fail } });
    relay.start();
    const socket = makeSocket();
    server().emit('connection', socket);
    queueReads(Buffer.alloc(8), Buffer.alloc(8));
    vi.advanceTimersByTime(40);
    expect(socket.send.mock.calls).toEqual([[Buffer.alloc(8)], [Buffer.alloc(8)]]);
    expect(fs.openSync).toHaveBeenCalledTimes(1);
  });
});
