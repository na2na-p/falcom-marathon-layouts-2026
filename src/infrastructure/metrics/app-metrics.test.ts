
import { Registry } from '@prometheus-io/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAppMetrics } from '@/infrastructure/metrics/app-metrics';

type AppMetricSources =
  Parameters<typeof createAppMetrics>[1];

const sources = {
  schedule: (): readonly { readonly status: string }[] => [
    { status: 'scheduled' }, { status: 'current' }, { status: 'scheduled' },
  ],
  timer: (): string => 'paused',
  spotify: (): { readonly connected: boolean; readonly expiresAt: string } => ({ connected: true, expiresAt: '' }),
};

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('アプリケーションメトリクス', () => {
  it('未設定の BGM は configured のみを公開し、未発生の時刻は公開しない', async () => {
    vi.useFakeTimers();
    const registry = new Registry();
    const schedule = vi.fn<AppMetricSources['schedule']>(sources.schedule);
    const timer = vi.fn<AppMetricSources['timer']>(sources.timer);
    const spotify = vi.fn<AppMetricSources['spotify']>(sources.spotify);
    using metrics = createAppMetrics(registry, { schedule, timer, spotify });
    expect(metrics).toBeDefined();
    const text = await registry.metrics();
    expect(text.split('\n').filter((line) => line.startsWith('falcom_marathon_bgm_')))
      .toEqual(['falcom_marathon_bgm_configured 0']);
    expect(text).not.toMatch(/^falcom_marathon_.*timestamp_seconds /mu);
    expect(vi.getTimerCount()).toBe(0);
    expect(text).toContain('falcom_marathon_schedule_entries{status="scheduled"} 2');
    expect(text).toContain('falcom_marathon_timer_state{state="paused"} 1');
    schedule.mockReturnValue([{ status: 'closing' }]);
    timer.mockReturnValue('finished');
    spotify.mockReturnValue({ connected: false, expiresAt: '2026-01-01T00:00:00Z' });
    const changed = await registry.metrics();
    expect(changed).toContain('falcom_marathon_schedule_entries{status="scheduled"} 0');
    expect(changed).toContain('falcom_marathon_schedule_entries{status="closing"} 1');
    expect(changed).toContain('falcom_marathon_timer_state{state="paused"} 0');
    expect(changed).toContain('falcom_marathon_timer_state{state="finished"} 1');
    expect(changed).toContain('falcom_marathon_spotify_link_connected 0');
    expect(changed).toContain('falcom_marathon_spotify_token_expires_timestamp_seconds 1767225600');
    spotify.mockReturnValue(undefined);
    expect(await registry.metrics()).not.toMatch(/^falcom_marathon_spotify_token_expires_timestamp_seconds /mu);
  });

  it('応答の記録は再生要求を変更せず明示した要求だけを反映する', async () => {
    const registry = new Registry();
    using metrics = createAppMetrics(registry, sources);
    metrics.configureBgm({
      playlistUri: 'spotify:playlist:p', apiBaseUrl: 'http://player',
      status: () => ({ connected: true, playbackState: 'stopped' }),
      modes: () => ({ repeat: true, shuffle: true }),
    });
    metrics.recordAck('bgm:play', 'ok', '');
    expect(await registry.metrics()).toContain('falcom_marathon_bgm_play_requested 0');

    metrics.recordPlaybackRequest(true);
    metrics.observePlayback('stopped');
    metrics.recordAck('bgm:stop', 'ok', '');

    expect(await registry.metrics()).toContain('falcom_marathon_bgm_play_requested 1');
    metrics.recordPlaybackRequest(false);
    expect(await registry.metrics()).toContain('falcom_marathon_bgm_play_requested 0');
  });

  it('プレイリストを完全一致で判定し、取得失敗でも直近成功時刻と実設定値を保持する', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const fetchStatus = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        context_uri: 'spotify:playlist:p', repeat_context: false, shuffle_context: true,
      })))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        context_uri: 'spotify:station:spotify:playlist:p', repeat_context: true, shuffle_context: false,
      })))
      .mockImplementation(() => new Promise(() => undefined));
    const registry = new Registry();
    using metrics = createAppMetrics(registry, sources);
    metrics.configureBgm({
      playlistUri: 'spotify:playlist:p', apiBaseUrl: 'http://player',
      status: () => ({ connected: false, playbackState: 'stopped' }),
      modes: () => ({ repeat: true, shuffle: false }),
    });
    const initial = await registry.metrics();
    expect(initial).not.toMatch(/^falcom_marathon_bgm_player_status_last_success_timestamp_seconds /mu);
    expect(initial).not.toMatch(/^falcom_marathon_bgm_repeat_enabled /mu);
    expect(initial).toContain('falcom_marathon_bgm_context_state{state="none"} 1');
    expect(fetchStatus).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15_000);
    const playlist = await registry.metrics();
    expect(playlist).toContain('falcom_marathon_bgm_context_state{state="playlist"} 1');
    expect(playlist).toContain('falcom_marathon_bgm_repeat_enabled 0');
    expect(playlist).toContain('falcom_marathon_bgm_shuffle_enabled 1');
    expect(playlist).toContain('falcom_marathon_bgm_repeat_setting 1');
    expect(playlist).toContain('falcom_marathon_bgm_shuffle_setting 0');
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await registry.metrics()).toContain('falcom_marathon_bgm_context_state{state="other"} 1');
    await vi.advanceTimersByTimeAsync(17_000);
    const failed = await registry.metrics();
    expect(failed).toContain('falcom_marathon_bgm_player_status_failures_total 1');
    expect(failed).toContain('falcom_marathon_bgm_player_status_last_success_timestamp_seconds 1030');
    expect(failed).toContain('falcom_marathon_bgm_repeat_enabled 1');
    expect(failed).toContain('falcom_marathon_bgm_shuffle_enabled 0');
    expect(fetchStatus).toHaveBeenCalledTimes(3);
  });

});
