import { once } from 'node:events';
import * as fs from 'node:fs';

import { Registry } from '@prometheus-io/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';

import { createPcmRelay } from '@/infrastructure/bgm/pcm-relay';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { createAppMetrics } from '@/infrastructure/metrics/app-metrics';

vi.mock('ws', { spy: true });
vi.mock('node:fs', { spy: true });
afterEach(() => { vi.restoreAllMocks(); });

describe('PCM の WebSocket 接続のメトリクス', () => {
  it('実際の接続と切断を接続数に反映し、PCM をクライアントへ送信する', async () => {
    const registry = new Registry();
    using metrics = createAppMetrics(registry, {
      schedule: () => [], timer: () => 'notStarted', spotify: () => undefined,
    });
    metrics.configureBgm({
      playlistUri: 'spotify:playlist:p', apiBaseUrl: 'http://127.0.0.1:1',
      status: () => ({ connected: true, playbackState: 'playing' }), modes: () => undefined,
    });
    vi.mocked(fs.existsSync).mockReturnValue(true);
    vi.mocked(fs.openSync).mockReturnValue(42);
    vi.mocked(fs.closeSync).mockReturnValue(undefined);
    vi.mocked(fs.readSync).mockReturnValue(0);
    using relay = createPcmRelay({
      errorReporter: NOOP_ERROR_REPORTER, metrics, pipePath: '/pipe/bgm.pcm', port: 0,
    });
    relay.start();
    const created = vi.mocked(WebSocketServer).mock.results.at(-1);
    if (created?.type !== 'return') throw new Error('WebSocket サーバーがありません');
    const server = created.value;
    if (server.address() === null) await once(server, 'listening');
    const address = server.address();
    if (typeof address === 'string' || address === null) throw new Error('TCP ポートがありません');
    const connection = once(server, 'connection');
    using client = {
      socket: new WebSocket(`ws://127.0.0.1:${address.port}`),
      [Symbol.dispose](): void { this.socket.terminate(); },
    };
    await once(client.socket, 'open');
    const socket: unknown = (await connection)[0];
    if (!(socket instanceof WebSocket)) throw new Error('接続がありません');
    expect(await registry.metrics()).toContain('falcom_marathon_bgm_pcm_relay_clients 1');
    const received = once(client.socket, 'message');
    vi.mocked(fs.readSync).mockImplementationOnce((_fd, buffer) => {
      if (!(buffer instanceof Buffer)) throw new Error('Buffer ではありません');
      return Buffer.from([1, 2, 3, 4]).copy(buffer);
    });
    const chunk: unknown = (await received)[0];
    expect(chunk).toEqual(Buffer.from([1, 2, 3, 4]));
    const disconnected = once(socket, 'close');
    client.socket.close();
    await disconnected;
    expect(await registry.metrics()).toContain('falcom_marathon_bgm_pcm_relay_clients 0');
  });
});
