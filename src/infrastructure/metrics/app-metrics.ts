import { Counter, Gauge, type Registry } from '@prometheus-io/client';

import { resolveBgmPlaybackModes } from '@/application/bgm-playback-mode-defaults';
import type { BgmPlaybackModesDTO } from '@/application/bgm-playback-read-contract';
import type { BgmPlaybackState } from '@/application/bgm-player-gateway';
import type { AppErrorCode } from '@/domain/shared/app-error';
import { createBgmPlaybackIntentMetrics } from '@/infrastructure/metrics/bgm-playback-intent-metrics';
import { createPlayerStatusSampler, type PlayerStatusSampler } from '@/infrastructure/metrics/player-status-sampler';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';

type Outcome = 'ok' | 'error';
type AppMetricSources = {
  readonly schedule: () => readonly { readonly status: string }[];
  readonly timer: () => string;
  readonly spotify: () => { readonly connected: boolean; readonly expiresAt: string } | undefined;
};
type BgmMetricSources = {
  readonly playlistUri: string;
  readonly apiBaseUrl: string;
  readonly status: () => {
    readonly connected: boolean;
    readonly playbackState: BgmPlaybackState;
  } | undefined;
  readonly modes: () => BgmPlaybackModesDTO | undefined;
};
export type AppMetrics = {
  readonly recordAck: (message: string, result: Outcome, code: AppErrorCode | '') => void;
  readonly recordMasterImport: (result: Outcome) => void;
  readonly recordLiveMirror: (result: Outcome) => void;
  readonly recordRecalculate: (result: Outcome, warnings: number) => void;
  readonly recordPlaybackRequest: (playing: boolean) => void;
  readonly observePlayback: (state: BgmPlaybackState) => void;
  readonly recordTrackChange: () => void;
  readonly recordPcmBytes: (bytes: number) => void;
  readonly bindPcmClients: (read: () => number) => void;
  readonly configureBgm: (sources: BgmMetricSources) => void;
};
const noop = (): void => undefined;
export const NOOP_APP_METRICS: AppMetrics = {
  recordAck: noop, recordMasterImport: noop, recordLiveMirror: noop, recordRecalculate: noop,
  recordPlaybackRequest: noop, observePlayback: noop, recordTrackChange: noop, recordPcmBytes: noop,
  bindPcmClients: noop, configureBgm: noop,
};

export const isolateAppMetrics = (metrics: AppMetrics): AppMetrics => {
  const safe = (action: () => void): void => {
    try { action(); } catch { /* 監視の実装にかかわらず業務処理から例外を隔離する。 */ }
  };
  return {
    recordAck: (...args): void => { safe(() => { metrics.recordAck(...args); }); },
    recordMasterImport: (...args): void => { safe(() => { metrics.recordMasterImport(...args); }); },
    recordLiveMirror: (...args): void => { safe(() => { metrics.recordLiveMirror(...args); }); },
    recordRecalculate: (...args): void => { safe(() => { metrics.recordRecalculate(...args); }); },
    recordPlaybackRequest: (playing): void => { safe(() => { metrics.recordPlaybackRequest(playing); }); },
    observePlayback: (...args): void => { safe(() => { metrics.observePlayback(...args); }); },
    recordTrackChange: (): void => { safe(() => { metrics.recordTrackChange(); }); },
    recordPcmBytes: (...args): void => { safe(() => { metrics.recordPcmBytes(...args); }); },
    bindPcmClients: (...args): void => { safe(() => { metrics.bindPcmClients(...args); }); },
    configureBgm: (...args): void => { safe(() => { metrics.configureBgm(...args); }); },
  };
};

export const createAppMetrics = (
  registry: Registry,
  sources: AppMetricSources,
): AppMetrics & Disposable => {
  const stopped: MutableRef<boolean> = { current: false };
  const safe = (action: () => void): void => {
    if (stopped.current) return;
    try { action(); } catch { /* 監視失敗で操作や音声中継を止めない。 */ }
  };
  const gauge = (suffix: string, read: () => number | undefined): Gauge => new Gauge({
    name: `falcom_marathon_${suffix}`, help: suffix, registers: [registry],
    collect(): void {
      this.remove();
      const value = read();
      if (value !== undefined) this.set(value);
    },
  });
  const timestamp = (suffix: string): Gauge => {
    const metric = new Gauge({ name: `falcom_marathon_${suffix}`, help: suffix, registers: [registry] });
    metric.remove();
    return metric;
  };
  const counter = (suffix: string): Counter<'result'> => new Counter({
    name: `falcom_marathon_${suffix}`, help: suffix, labelNames: ['result'], registers: [registry],
  });
  const oneHot = (suffix: string, label: string, values: readonly string[], read: () => string | undefined): void => {
    new Gauge({
      name: `falcom_marathon_${suffix}`, help: suffix, labelNames: [label], registers: [registry],
      collect(): void {
        const current = read();
        values.forEach((value) => { this.set({ [label]: value }, Number(current === value)); });
      },
    });
  };
  const acks = new Counter({
    name: 'falcom_marathon_message_acks_total', help: 'Message acknowledgements.',
    labelNames: ['message', 'result', 'code'], registers: [registry],
  });
  const imports = counter('master_import_total');
  const importSuccess = timestamp('master_import_last_success_timestamp_seconds');
  const mirrors = counter('live_mirror_writes_total');
  const mirrorSuccess = timestamp('live_mirror_last_success_timestamp_seconds');
  const recalculations = counter('recalculate_total');
  const warnings = new Gauge({
    name: 'falcom_marathon_recalculate_warnings', help: 'Warnings in the last recalculation.', registers: [registry],
  });
  new Gauge({
    name: 'falcom_marathon_schedule_entries', help: 'Schedule entries by status.',
    labelNames: ['status'], registers: [registry],
    collect(): void {
      const entries = sources.schedule();
      ['scheduled', 'current', 'closing', 'finished', 'cancelled'].forEach((status) => {
        this.set({ status }, entries.filter((entry) => entry.status === status).length);
      });
    },
  });
  oneHot('timer_state', 'state', ['notStarted', 'running', 'paused', 'finished', 'forfeit'], sources.timer);
  gauge('spotify_link_connected', () => Number(sources.spotify()?.connected ?? false));
  gauge('spotify_token_expires_timestamp_seconds', () => {
    const time = Date.parse(sources.spotify()?.expiresAt ?? '') / 1000;
    return Number.isFinite(time) ? time : undefined;
  });
  const bgm: MutableRef<{
    readonly bytes: Counter;
    readonly tracks: Counter;
    readonly trackTime: Gauge;
    readonly sampler: PlayerStatusSampler;
  } | undefined> = { current: undefined };
  const intent = createBgmPlaybackIntentMetrics();
  const clients: MutableRef<() => number> = { current: () => 0 };
  gauge('bgm_configured', () => Number(bgm.current !== undefined));
  return {
    recordAck: (message, result, code): void => {
      safe(() => {
        acks.inc({ message, result, code });
      });
    },
    recordMasterImport: (result): void => {
      safe(() => {
        imports.inc({ result });
        if (result === 'ok') importSuccess.set(Date.now() / 1000);
      });
    },
    recordLiveMirror: (result): void => {
      safe(() => {
        mirrors.inc({ result });
        if (result === 'ok') mirrorSuccess.set(Date.now() / 1000);
      });
    },
    recordRecalculate: (result, count): void => {
      safe(() => {
        recalculations.inc({ result });
        warnings.set(count);
      });
    },
    recordPlaybackRequest: (playing): void => {
      safe(() => { if (bgm.current !== undefined) intent.request(playing); });
    },
    observePlayback: (state): void => {
      safe(() => { intent.observe(state); });
    },
    recordTrackChange: (): void => {
      safe(() => {
        bgm.current?.tracks.inc();
        bgm.current?.trackTime.set(Date.now() / 1000);
      });
    },
    recordPcmBytes: (bytes): void => { safe(() => { bgm.current?.bytes.inc(bytes); }); },
    bindPcmClients: (read): void => {
      safe(() => {
        // eslint-disable-next-line functional/immutable-data -- 接続数は登録簿から scrape 時に読む
        clients.current = read;
      });
    },
    configureBgm: (input): void => {
      safe(() => {
        if (bgm.current !== undefined) return;
        gauge('bgm_player_connected', () => Number(input.status()?.connected ?? false));
        oneHot('bgm_playback_state', 'state', ['playing', 'paused', 'stopped'],
          () => input.status()?.playbackState ?? 'stopped');
        gauge('bgm_play_requested', () => Number(intent.read()));
        gauge('bgm_pcm_relay_clients', () => clients.current());
        const bytes = new Counter({
          name: 'falcom_marathon_bgm_pcm_relayed_bytes_total', help: 'PCM bytes broadcast.', registers: [registry],
        });
        const tracks = new Counter({
          name: 'falcom_marathon_bgm_track_changes_total', help: 'Observed track changes.', registers: [registry],
        });
        const trackTime = timestamp('bgm_last_track_change_timestamp_seconds');
        const lastSuccess = timestamp('bgm_player_status_last_success_timestamp_seconds');
        const failures = new Counter({
          name: 'falcom_marathon_bgm_player_status_failures_total', help: 'Failed status polls.', registers: [registry],
        });
        const sampler = createPlayerStatusSampler({
          apiBaseUrl: input.apiBaseUrl, fetch: globalThis.fetch,
          setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval,
          setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
          onSuccess: () => { safe(() => { lastSuccess.set(Date.now() / 1000); }); },
          onFailure: () => { safe(() => { failures.inc(); }); },
        });
        oneHot('bgm_context_state', 'state', ['playlist', 'other', 'none'], () => {
          const uri = sampler.read()?.context_uri;
          if (uri === undefined || uri === null || uri === '') return 'none';
          return uri === input.playlistUri ? 'playlist' : 'other';
        });
        gauge('bgm_repeat_enabled', () => {
          const value = sampler.read()?.repeat_context;
          return value === undefined ? undefined : Number(value);
        });
        gauge('bgm_shuffle_enabled', () => {
          const value = sampler.read()?.shuffle_context;
          return value === undefined ? undefined : Number(value);
        });
        gauge('bgm_repeat_setting', () => Number(resolveBgmPlaybackModes(input.modes()).repeat));
        gauge('bgm_shuffle_setting', () => Number(resolveBgmPlaybackModes(input.modes()).shuffle));
        // eslint-disable-next-line functional/immutable-data -- BGM 固有の監視資源を停止処理に所有させる
        bgm.current = { bytes, tracks, trackTime, sampler };
      });
    },
    [Symbol.dispose](): void {
      // eslint-disable-next-line functional/immutable-data -- 停止後の記録を無効化する
      stopped.current = true;
      bgm.current?.sampler[Symbol.dispose]();
    },
  };
};
