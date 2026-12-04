import { Registry } from '@prometheus-io/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAppMetrics } from '@/infrastructure/metrics/app-metrics';
import { createPlayerStatusSampler } from '@/infrastructure/metrics/player-status-sampler';

const status = { context_uri: 'spotify:playlist:p', repeat_context: true, shuffle_context: false };

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('プレイヤー状態の定期取得', () => {
  it('15 秒ごとに取得し、タイムアウト時は直近成功値を保持して停止時に通信を中断する', async () => {
    vi.useFakeTimers();
    const fetchStatus = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(status)))
      .mockImplementation(() => new Promise(() => undefined));
    const success = vi.fn();
    const failure = vi.fn();
    using sampler = createPlayerStatusSampler({
      apiBaseUrl: 'http://player/', fetch: fetchStatus,
      setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval,
      setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
      onSuccess: success, onFailure: failure,
    });
    expect(sampler.read()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchStatus).toHaveBeenCalledTimes(1);
    expect(sampler.read()).toEqual(status);
    await vi.advanceTimersByTimeAsync(17_000);
    expect(failure).toHaveBeenCalledTimes(1);
    expect(success).toHaveBeenCalledTimes(1);
    expect(sampler.read()).toEqual(status);
    await vi.advanceTimersByTimeAsync(13_000);
    const signal = fetchStatus.mock.calls.at(-1)?.[1]?.signal;
    sampler[Symbol.dispose]();
    expect(signal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchStatus).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('json が応答しなくても 2 秒で中断し、失敗回数だけ増やして直近成功値と時刻を保持する', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const json = vi.fn(() => new Promise<unknown>(() => undefined));
    const response = new Response();
    vi.spyOn(response, 'json').mockImplementation(json);
    const fetchStatus = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify(status)))
      .mockResolvedValueOnce(response);
    const registry = new Registry();
    using metrics = createAppMetrics(registry, {
      schedule: () => [], timer: () => 'notStarted', spotify: () => undefined,
    });
    metrics.configureBgm({
      playlistUri: status.context_uri, apiBaseUrl: 'http://player',
      status: () => undefined, modes: () => undefined,
    });
    await vi.advanceTimersByTimeAsync(15_000);
    const before = await registry.metrics();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(json).toHaveBeenCalledOnce();
    const signal = fetchStatus.mock.calls.at(-1)?.[1]?.signal;
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(await registry.metrics()).toContain('falcom_marathon_bgm_player_status_failures_total 0');
    await vi.advanceTimersByTimeAsync(1);
    const after = await registry.metrics();
    expect(signal?.aborted).toBe(true);
    expect(after).toContain('falcom_marathon_bgm_player_status_failures_total 1');
    for (const prefix of ['bgm_context_state', 'bgm_repeat_enabled', 'bgm_shuffle_enabled',
      'bgm_player_status_last_success_timestamp_seconds']) {
      const values = (text: string): readonly string[] => text.split('\n')
        .filter((line) => line.startsWith(`falcom_marathon_${prefix}`));
      expect(values(after)).toEqual(values(before));
    }
  });

});
