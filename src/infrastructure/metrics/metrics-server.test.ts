import { once } from 'node:events';
import * as http from 'node:http';
import * as perfHooks from 'node:perf_hooks';

import { Registry } from '@prometheus-io/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { startMetricsServer } from '@/infrastructure/metrics/metrics-server';

vi.mock('node:http', { spy: true });
vi.mock('node:perf_hooks', { spy: true });

beforeEach(() => { vi.mocked(http.createServer).mockClear(); });

const latestServer = (): http.Server => {
  const result = vi.mocked(http.createServer).mock.results.at(-1);
  if (result?.type !== 'return') throw new Error('メトリクスサーバがありません');
  return result.value;
};

const listeningPort = async (server: http.Server): Promise<number> => {
  if (!server.listening) await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('TCP ポートがありません');
  return address.port;
};

describe('メトリクス HTTP サーバ', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('GET のみを受け付け、既定メトリクスとバージョンを返し、停止後は接続を閉じる', async () => {
    using metrics = startMetricsServer({
      errorReporter: NOOP_ERROR_REPORTER,
      registry: new Registry(),
      resource: undefined,
      port: 0,
      version: '1.2.3',
      warn: vi.fn(),
    });
    const server = latestServer();
    const port = await listeningPort(server);
    const url = `http://127.0.0.1:${port}`;
    const response = await fetch(`${url}/metrics`);
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(body).toContain('falcom_marathon_extension_info{version="1.2.3"} 1');
    expect(body).toMatch(/^process_cpu_user_seconds_total /m);
    expect(body).toMatch(/^nodejs_eventloop_lag_mean_seconds /m);
    expect((await fetch(`${url}/unknown`)).status).toBe(404);
    const post = await fetch(`${url}/metrics`, { method: 'POST' });
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET');
    const closed = once(server, 'close');
    metrics[Symbol.dispose]();
    await closed;
    await expect(fetch(`${url}/metrics`)).rejects.toThrow();
  });

  it('同一プロセス内の二つの起動で登録が衝突しない', async () => {
    using first = startMetricsServer({
      errorReporter: NOOP_ERROR_REPORTER,
      registry: new Registry(),
      resource: undefined,
      port: 0,
      version: 'first',
      warn: vi.fn(),
    });
    const firstServer = latestServer();
    using second = startMetricsServer({
      errorReporter: NOOP_ERROR_REPORTER,
      registry: new Registry(),
      resource: undefined,
      port: 0,
      version: 'second',
      warn: vi.fn(),
    });
    const ports = await Promise.all([listeningPort(firstServer), listeningPort(latestServer())]);
    const bodies = await Promise.all(ports.map(async (port) => {
      const response = await fetch(`http://127.0.0.1:${port}/metrics`);
      return response.text();
    }));
    expect(bodies[0]).toContain('version="first"');
    expect(bodies[0]).not.toContain('version="second"');
    expect(bodies[1]).toContain('version="second"');
    first[Symbol.dispose]();
    second[Symbol.dispose]();
  });

  it('使用中ポートへの listen 失敗は warn に留める', async () => {
    using occupied = {
      server: http.createServer(),
      [Symbol.dispose](): void { this.server.close(); },
    };
    occupied.server.listen(0);
    const port = await listeningPort(occupied.server);
    const warn = vi.fn();
    using metrics = startMetricsServer({
      errorReporter: NOOP_ERROR_REPORTER,
      registry: new Registry(),
      resource: undefined,
      port,
      version: '1',
      warn,
    });
    await once(latestServer(), 'error');
    metrics[Symbol.dispose]();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('EADDRINUSE'));
  });
});

describe('メトリクスの収集', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  const requestMetrics = async (server: http.Server): Promise<{
    readonly writeHead: ReturnType<typeof vi.fn>;
    readonly end: ReturnType<typeof vi.fn>;
  }> => {
    const completed = Promise.withResolvers<undefined>();
    const end = vi.fn(() => { completed.resolve(undefined); });
    const writeHead = vi.fn(() => ({ end }));
    server.emit('request', { method: 'GET', url: '/metrics' }, { writeHead, destroyed: false });
    await completed.promise;
    return { writeHead, end };
  };

  it('停止でイベントループ監視を無効化し、再起動後も有限な非負の値を返す', async () => {
    vi.spyOn(http.Server.prototype, 'listen').mockReturnThis();
    const monitor = vi.mocked(perfHooks.monitorEventLoopDelay);
    monitor.mockClear();
    using first = startMetricsServer({
      errorReporter: NOOP_ERROR_REPORTER,
      registry: new Registry(),
      resource: undefined,
      port: 0,
      version: 'first',
      warn: vi.fn(),
    });
    const firstMonitor = monitor.mock.results[0];
    if (firstMonitor?.type !== 'return') throw new Error('イベントループ監視がありません');
    const histogram = firstMonitor.value;
    expect(histogram.enable()).toBe(false);
    const reset = vi.spyOn(histogram, 'reset');
    const response = await requestMetrics(latestServer());
    const body: unknown = response.end.mock.calls[0]?.[0];
    if (typeof body !== 'string') throw new Error('メトリクスがありません');
    expect(reset).toHaveBeenCalledTimes(1);
    first[Symbol.dispose]();
    expect(histogram.disable()).toBe(false);
    const values = body.split('\n').filter((line) => /^(?:process_|nodejs_)/u.test(line));
    expect(values).toHaveLength(11);
    values.forEach((line) => {
      const value = Number(line.split(' ')[1]);
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
    });
    using second = startMetricsServer({
      errorReporter: NOOP_ERROR_REPORTER,
      registry: new Registry(),
      resource: undefined,
      port: 0,
      version: 'second',
      warn: vi.fn(),
    });
    const secondMonitor = monitor.mock.results[1];
    if (secondMonitor?.type !== 'return') throw new Error('再起動後のイベントループ監視がありません');
    const restarted = secondMonitor.value;
    expect(restarted.enable()).toBe(false);
    expect((await requestMetrics(latestServer())).writeHead).toHaveBeenCalledWith(200, expect.any(Object));
    second[Symbol.dispose]();
    expect(restarted.disable()).toBe(false);
  });

  it('CPU の累積値を scrape ごとに加算せず、単調増加する counter として返す', async () => {
    vi.spyOn(http.Server.prototype, 'listen').mockReturnThis();
    vi.spyOn(process, 'cpuUsage')
      .mockReturnValueOnce({ user: 2_000_000, system: 1_000_000 })
      .mockReturnValue({ user: 3_000_000, system: 2_000_000 });
    using metrics = startMetricsServer({
      errorReporter: NOOP_ERROR_REPORTER,
      registry: new Registry(),
      resource: undefined,
      port: 0,
      version: '1',
      warn: vi.fn(),
    });
    const first = await requestMetrics(latestServer());
    const second = await requestMetrics(latestServer());
    expect(first.end).toHaveBeenCalledWith(expect.stringMatching(/^process_cpu_seconds_total 3$/mu));
    expect(second.end).toHaveBeenCalledWith(expect.stringMatching(/^process_cpu_seconds_total 5$/mu));
    expect(second.end).toHaveBeenCalledWith(expect.stringContaining('# TYPE process_cpu_seconds_total counter'));
    metrics[Symbol.dispose]();
  });

  it('収集が失敗しても warn と HTTP 500 に留め、次の scrape は成功する', async () => {
    vi.spyOn(http.Server.prototype, 'listen').mockReturnThis();
    const warn = vi.fn();
    using metrics = startMetricsServer({
      errorReporter: NOOP_ERROR_REPORTER,
      registry: new Registry(),
      resource: undefined,
      port: 0,
      version: '1',
      warn,
    });
    vi.spyOn(Registry.prototype, 'metrics').mockRejectedValueOnce(new Error('収集エラー'));
    const failed = await requestMetrics(latestServer());
    const recovered = await requestMetrics(latestServer());
    expect(failed.writeHead).toHaveBeenCalledWith(500);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('収集エラー'));
    expect(recovered.writeHead).toHaveBeenCalledWith(200, expect.any(Object));
    metrics[Symbol.dispose]();
  });
});
