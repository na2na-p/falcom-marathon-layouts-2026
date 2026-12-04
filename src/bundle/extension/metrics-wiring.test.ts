import { Registry } from '@prometheus-io/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  bgmPlayMessage,
  bgmStopMessage,
  bgmPlayTrackMessage,
} from '@/application/bgm-control-contract';
import { bgmSetBarFrameOnlyMessage } from '@/application/bgm-overlay-frame-contract';
import type { BgmStatusDTO } from '@/application/bgm-playback-read-contract';
import type { BgmPlayerGateway } from '@/application/bgm-player-gateway';
import { LiveScheduleMirrorSynchronizer } from '@/application/live-schedule-mirror-synchronizer';
import { spotifySearchTracksMessage } from '@/application/spotify-playlist-contract';
import { createBgmStatusProjector } from '@/bundle/extension/bgm-status-projector';
import { wireMetricsFromEnv } from '@/bundle/extension/metrics';
import { observeRecalculation } from '@/bundle/extension/observed-recalculation';
import type { AckLike } from '@/bundle/extension/respond';
import type { WireServerAPILike } from '@/bundle/extension/wire';
import {
  registerHandlers,
} from '@/bundle/extension/wire';
import { GameCatalog } from '@/domain/game/game-catalog';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import { appError } from '@/domain/shared/app-error';
import { err, ok } from '@/domain/shared/result';
import type { createGoLibrespotEventsClient } from '@/infrastructure/bgm/go-librespot-events-client';
import { createUnconfiguredBgmPlayerGateway } from '@/infrastructure/bgm/unconfigured-bgm-player-gateway';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { LiveMirrorSynchronizationQueue } from '@/infrastructure/live-mirror/live-mirror-synchronization-queue';
import { MirroringLiveScheduleRepository } from '@/infrastructure/live-mirror/mirroring-live-schedule-repository';
import type { AppMetrics } from '@/infrastructure/metrics/app-metrics';
import { createAppMetrics } from '@/infrastructure/metrics/app-metrics';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';
import type { SpotifyTokenStore } from '@/infrastructure/spotify/spotify-token-store';
import type { createSpotifyWebApiGateway } from '@/infrastructure/spotify/spotify-web-api-gateway';
import { createUnconfiguredSpotifyWebApiGateway } from '@/infrastructure/spotify/spotify-web-api-gateway';
import {
  buildWiringFromEnv, wireBgmFromEnv, wireSpotifyFromEnv,
} from '@/test/helpers/extension-subsystem-wiring-mocks';
import { createNamedReplicantCells, createNamedReplicantDeclaration } from '@/test/named-replicant-store';

type GoLibrespotEventsClient =
  ReturnType<typeof createGoLibrespotEventsClient>;

type GoLibrespotEventsClientDeps =
  Parameters<typeof createGoLibrespotEventsClient>[0];

type SpotifyWebApiGateway =
  ReturnType<typeof createSpotifyWebApiGateway>;

type Handler = (data: unknown, ack: AckLike | undefined) => void | Promise<void>;
const createApi = (): {
  readonly api: WireServerAPILike;
  readonly send: (name: string, data: unknown) => Promise<unknown>;
} => {
  const handlers: MutableRef<ReadonlyMap<string, Handler>> = { current: new Map() };
  const api: WireServerAPILike = {
    Replicant: createNamedReplicantDeclaration(createNamedReplicantCells({})).declare,
    log: { info: vi.fn(), warn: vi.fn() },
    listenFor: (name, handler): void => {
      // eslint-disable-next-line functional/immutable-data -- NodeCG 登録境界の観察
      handlers.current = new Map([...handlers.current, [name, handler]]);
    },
  };
  return {
    api,
    send: async (name, data): Promise<unknown> => {
      const handler = handlers.current.get(name);
      if (handler === undefined) throw new Error(`未登録: ${name}`);
      const ack = vi.fn<AckLike>();
      await handler(data, ack);
      expect(ack).toHaveBeenCalledTimes(1);
      expect(ack.mock.calls[0]?.[0]).toBeNull();
      return ack.mock.calls[0]?.[1];
    },
  };
};
const sources = {
  schedule: (): readonly { readonly status: string }[] => [],
  timer: (): string => 'notStarted',
  spotify: (): undefined => undefined,
};
const config = { playlistUri: 'spotify:playlist:p', librespotApiUrl: 'http://player',
  pcmPipePath: '/pipe/bgm', pcmWsPort: 9091 };
const inert = (): void => undefined;
const resource = { start: inert, stop: inert, [Symbol.dispose]: inert };

const fail = (): never => { throw new Error('計測失敗'); };
const throwingMetrics: AppMetrics = {
  recordPlaybackRequest: fail, recordAck: fail, recordMasterImport: fail,
  recordLiveMirror: fail, recordRecalculate: fail,
  observePlayback: fail, recordTrackChange: fail, recordPcmBytes: fail,
  bindPcmClients: fail, configureBgm: fail,
};

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe('メトリクスの実配線', () => {
  it('共通・BGM・Spotify の各登録経路の成功と失敗を一度ずつ計上する', async () => {
    const { api, send } = createApi();
    const registry = new Registry();
    using metrics = createAppMetrics(registry, sources);
    registerHandlers(api, buildWiringFromEnv(api, {
      errorReporter: NOOP_ERROR_REPORTER,
      masterGateway: { fetchMaster: () => Promise.resolve(err(appError('EXTERNAL', '失敗'))) },
      liveMirrorGateway: { mirror: () => Promise.resolve(ok('written' as const)) }, now: () => '', metrics,
    }), metrics);
    using bgm = wireBgmFromEnv(api, {
      librespotApiUrl: config.librespotApiUrl, pcmPipePath: config.pcmPipePath, pcmWsPort: config.pcmWsPort,
    }, { errorReporter: NOOP_ERROR_REPORTER, metrics });
    expect(bgm).toBeDefined();
    wireSpotifyFromEnv(api, { errorReporter: NOOP_ERROR_REPORTER, metrics }, {
      clientId: 'client', tokenStorePath: '/unused', playlistUri: config.playlistUri,
    }, {
      gatewayFactory: (): SpotifyWebApiGateway => ({
        ...createUnconfiguredSpotifyWebApiGateway(), searchTracks: () => Promise.resolve(ok([])),
      }),
      tokenStoreFactory: (): SpotifyTokenStore => ({
        load: () => Promise.resolve(undefined), save: () => Promise.resolve(ok(undefined)),
        clear: () => Promise.resolve(ok(undefined)),
      }),
    });
    await send('layoutDisplay:set', { showDate: true });
    await send('layoutDisplay:set', {});
    await send(bgmSetBarFrameOnlyMessage.name, { enabled: true });
    await send(bgmSetBarFrameOnlyMessage.name, {});
    await send(spotifySearchTracksMessage.name, { query: '曲' });
    await send(spotifySearchTracksMessage.name, { query: '' });
    const text = await registry.metrics();
    ['layoutDisplay:set', bgmSetBarFrameOnlyMessage.name, spotifySearchTracksMessage.name]
      .forEach((message) => {
        expect(text).toContain(`falcom_marathon_message_acks_total{message="${message}",result="ok",code=""} 1`);
        expect(text).toContain(
          `falcom_marathon_message_acks_total{message="${message}",result="error",code="VALIDATION"} 1`,
        );
      });
  });

  it('最初の再生状態を意図の初期値にし、成功した操作だけで意図を変更する', async () => {
    vi.useFakeTimers();
    const { api, send } = createApi();
    const registry = new Registry();
    using metrics = createAppMetrics(registry, sources);
    const pause = vi.fn<BgmPlayerGateway['pause']>(() => Promise.resolve(ok(undefined)));
    using bgm = wireBgmFromEnv(api, config, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics, eventsClientFactory: () => resource, relayFactory: () => resource,
      gatewayFactory: (): BgmPlayerGateway => ({
        ...createUnconfiguredBgmPlayerGateway(),
        fetchStatus: () => Promise.resolve(ok({ playbackState: 'playing', volumePercent: 20, nowPlaying: null })),
        pause, play: () => Promise.resolve(ok(undefined)), playFrom: () => Promise.resolve(ok(undefined)),
      }),
    });
    expect(bgm).toBeDefined();
    await Promise.resolve();
    expect(await registry.metrics()).toContain('falcom_marathon_bgm_play_requested 1');
    await send(bgmStopMessage.name, undefined);
    expect(await registry.metrics()).toContain('falcom_marathon_bgm_play_requested 0');
    await send(bgmPlayTrackMessage.name, { trackUri: 'spotify:track:t' });
    expect(await registry.metrics()).toContain('falcom_marathon_bgm_play_requested 1');
    pause.mockResolvedValueOnce(err(appError('EXTERNAL', '停止失敗')));
    await send(bgmStopMessage.name, undefined);
    expect(await registry.metrics()).toContain('falcom_marathon_bgm_play_requested 1');
    await send(bgmStopMessage.name, undefined);
    expect(await registry.metrics()).toContain('falcom_marathon_bgm_play_requested 0');
    await send(bgmPlayMessage.name, undefined);
    expect(await registry.metrics()).toContain('falcom_marathon_bgm_play_requested 1');
  });

  it('最初の paused を初期意図にし、曲の URI が変わったときだけ時刻と回数を更新する', async () => {
    vi.useFakeTimers();
    const { api } = createApi();
    const registry = new Registry();
    vi.setSystemTime(234_000);
    using metrics = createAppMetrics(registry, sources);
    const events = vi.fn((deps: GoLibrespotEventsClientDeps): GoLibrespotEventsClient => {
      expect(deps.wsUrl).toContain('/events');
      return resource;
    });
    using bgm = wireBgmFromEnv(api, config, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics, eventsClientFactory: events, relayFactory: () => resource,
      gatewayFactory: (): BgmPlayerGateway => ({
        ...createUnconfiguredBgmPlayerGateway(),
        fetchStatus: () => Promise.resolve(ok({ playbackState: 'paused', volumePercent: 20, nowPlaying: null })),
      }),
    });
    expect(bgm).toBeDefined();
    await Promise.resolve();
    const listener = events.mock.calls[0]?.[0].listener;
    if (listener === undefined) throw new Error('イベント購読がありません');
    expect(await registry.metrics()).not.toMatch(/^falcom_marathon_bgm_last_track_change_timestamp_seconds /mu);
    listener.onConnectedChange(true);
    listener.onEvent({ playbackState: 'playing' });
    const track = { trackUri: 'spotify:track:a', trackName: '曲', artistNames: [], albumName: '' };
    listener.onEvent({ nowPlaying: track });
    listener.onEvent({ nowPlaying: track });
    listener.onEvent({ nowPlaying: { ...track, trackUri: 'spotify:track:b' } });
    const text = await registry.metrics();
    expect(text).toContain('falcom_marathon_bgm_play_requested 0');
    expect(text).toContain('falcom_marathon_bgm_player_connected 1');
    expect(text).toContain('falcom_marathon_bgm_playback_state{state="playing"} 1');
    expect(text).toContain('falcom_marathon_bgm_playback_state{state="paused"} 0');
    expect(text).toContain('falcom_marathon_bgm_track_changes_total 2');
    expect(text).toContain('falcom_marathon_bgm_last_track_change_timestamp_seconds 234');
  });

  it('マスタ取込と連鎖する再計算・ミラーを結果と成功時刻で計上する', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(123_000);
    const { api, send } = createApi();
    const registry = new Registry();
    using metrics = createAppMetrics(registry, sources);
    const mirror = vi.fn().mockResolvedValueOnce(err(appError('EXTERNAL', '書込失敗')))
      .mockResolvedValue(ok('written' as const));
    registerHandlers(api, buildWiringFromEnv(api, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics, now: () => '2026-01-01T00:00:00Z', liveMirrorGateway: { mirror },
      masterGateway: { fetchMaster: () => Promise.resolve(ok({
        games: [], skipped: [], skippedGameIds: [], warnings: [], scheduledTimings: [],
        backupGameIds: [], scheduleEnding: null,
      })) },
    }), metrics);
    expect(await registry.metrics()).not.toMatch(/^falcom_marathon_.*last_success_timestamp_seconds /mu);
    await send('master:import', {});
    await send('master:import', { mode: 'replace' });
    const text = await registry.metrics();
    expect(text).toContain('falcom_marathon_master_import_total{result="ok"} 1');
    expect(text).toContain('falcom_marathon_master_import_total{result="error"} 1');
    expect(text).toContain('falcom_marathon_master_import_last_success_timestamp_seconds 123');
    expect(text).toContain('falcom_marathon_live_mirror_writes_total{result="error"} 1');
    expect(text).toContain('falcom_marathon_live_mirror_writes_total{result="ok"} 1');
    expect(text).toContain('falcom_marathon_live_mirror_last_success_timestamp_seconds 123');
    expect(text).toContain('falcom_marathon_recalculate_total{result="ok"} 1');
    expect(text).toContain('falcom_marathon_recalculate_warnings 0');
  });

  it('再計算の警告数を直近の結果で置換し、例外も失敗に数える', async () => {
    const registry = new Registry();
    using metrics = createAppMetrics(registry, sources);
    const execute = vi.fn().mockResolvedValueOnce(ok({ warnings: ['警告', '警告'] }))
      .mockResolvedValueOnce(err(appError('EXTERNAL', '失敗'))).mockRejectedValueOnce(new Error('例外'));
    const recalculate = observeRecalculation({ execute }, metrics);
    await recalculate.execute({ now: '' });
    expect(await registry.metrics()).toContain('falcom_marathon_recalculate_warnings 2');
    await recalculate.execute({ now: '' });
    expect(await registry.metrics()).toContain('falcom_marathon_recalculate_warnings 0');
    await expect(recalculate.execute({ now: '' })).rejects.toThrow('例外');
    expect(await registry.metrics()).toContain('falcom_marathon_recalculate_total{result="error"} 2');
  });

  it('全メソッドが例外を投げる recorder でも三経路と取込の元の ack を届ける', async () => {
    const { api, send } = createApi();
    const metrics = throwingMetrics;
    const relayStarted = vi.fn();
    registerHandlers(api, buildWiringFromEnv(api, {
      errorReporter: NOOP_ERROR_REPORTER,
      masterGateway: { fetchMaster: () => Promise.resolve(err(appError('EXTERNAL', '取込失敗'))) },
      liveMirrorGateway: { mirror: () => Promise.resolve(ok('written' as const)) }, now: () => '', metrics,
    }), metrics);
    using bgm = wireBgmFromEnv(api, config, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics, eventsClientFactory: () => resource, relayFactory: (deps) => {
        deps.metrics.bindPcmClients(() => 0);
        return { ...resource, start: relayStarted };
      },
      gatewayFactory: () => createUnconfiguredBgmPlayerGateway(),
    });
    expect(bgm).toBeDefined();
    expect(relayStarted).toHaveBeenCalledOnce();
    wireSpotifyFromEnv(api, { errorReporter: NOOP_ERROR_REPORTER, metrics }, {
      clientId: 'client', tokenStorePath: '/unused', playlistUri: config.playlistUri,
    }, {
      gatewayFactory: (): SpotifyWebApiGateway => ({
        ...createUnconfiguredSpotifyWebApiGateway(), searchTracks: () => Promise.resolve(ok([])),
      }),
      tokenStoreFactory: (): SpotifyTokenStore => ({
        load: () => Promise.resolve(undefined), save: () => Promise.resolve(ok(undefined)),
        clear: () => Promise.resolve(ok(undefined)),
      }),
    });
    expect(await send('layoutDisplay:set', { showDate: true })).toMatchObject({ success: true });
    expect(await send(bgmSetBarFrameOnlyMessage.name, { enabled: true })).toMatchObject({ success: true });
    expect(await send(spotifySearchTracksMessage.name, { query: '曲' })).toEqual(ok([]));
    expect(await send('master:import', { mode: 'replace' })).toEqual(err(appError('EXTERNAL', '取込失敗')));
    for (const message of ['layoutDisplay:set', bgmSetBarFrameOnlyMessage.name,
      spotifySearchTracksMessage.name]) {
      expect(await send(message, {})).toMatchObject({ success: false, error: { code: 'VALIDATION' } });
    }
  });

  it('全メソッドが例外を投げる recorder でも再生状態と曲を射影する', async () => {
    const replicant: ReplicantValueStore<BgmStatusDTO> = { value: undefined };
    const projector = createBgmStatusProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: throwingMetrics, bgmStatusReplicant: replicant, streamPort: 9091,
    });
    const track = { trackUri: 'spotify:track:a', trackName: '曲', artistNames: [], albumName: '' };
    projector.start();
    await projector.synchronize(() => Promise.resolve(ok({
      playbackState: 'paused', volumePercent: 20, nowPlaying: track,
    })));
    expect(replicant.value).toMatchObject({ playbackState: 'paused', nowPlaying: track });
    projector.handleEvent({ playbackState: 'playing' });
    expect(replicant.value?.playbackState).toBe('playing');
    projector.handleEvent({ nowPlaying: { ...track, trackUri: 'spotify:track:b' } });
    expect(replicant.value?.nowPlaying?.trackUri).toBe('spotify:track:b');
  });

  it('全メソッドが例外を投げる recorder でも失敗したミラーの次の書込を実行する', async () => {
    const schedule = LiveSchedule.create({ entries: [] });
    const catalog = GameCatalog.create([]);
    if (!schedule.success || !catalog.success) throw new Error('生成失敗');
    const first = Promise.withResolvers<ReturnType<typeof err>>();
    const second = Promise.withResolvers<undefined>();
    const mirror = vi.fn().mockReturnValueOnce(first.promise).mockImplementationOnce(() => {
      second.resolve(undefined);
      return Promise.resolve(ok(undefined));
    });
    const synchronizer = new LiveScheduleMirrorSynchronizer({
      gameCatalogRepository: {
        load: (): typeof catalog => catalog, save: (): ReturnType<typeof ok<undefined>> => ok(undefined),
      },
      runRepository: {
        findByGameId: (): ReturnType<typeof ok<undefined>> => ok(undefined),
        save: (): ReturnType<typeof ok<undefined>> => ok(undefined),
        remove: (): ReturnType<typeof ok<undefined>> => ok(undefined),
        removeAll: (): ReturnType<typeof ok<undefined>> => ok(undefined) },
      mirrorGateway: { mirror },
    });
    const queue = new LiveMirrorSynchronizationQueue({
      onMirrorFailure: (): void => undefined,
      errorReporter: NOOP_ERROR_REPORTER, metrics: throwingMetrics,
      synchronize: (snapshot): ReturnType<LiveScheduleMirrorSynchronizer['synchronize']> =>
        synchronizer.synchronize(snapshot),
    });
    const repository = new MirroringLiveScheduleRepository({
      inner: { load: (): typeof schedule => schedule, save: (): ReturnType<typeof ok<undefined>> => ok(undefined) },
      requestSynchronization: (snapshot): void => { queue.request(snapshot); },
    });
    expect(repository.save(schedule.data)).toEqual(ok(undefined));
    expect(repository.save(schedule.data)).toEqual(ok(undefined));
    first.resolve(err(appError('EXTERNAL', '書込失敗')));
    await second.promise;
    expect(mirror).toHaveBeenCalledTimes(2);
  });

  it('全メソッドが例外を投げる recorder でも再計算自身の Result と例外を返す', async () => {
    const success = ok({ warnings: ['警告'] });
    const failure = err(appError('EXTERNAL', '再計算失敗'));
    const cause = new Error('元の例外');
    const execute = vi.fn().mockResolvedValueOnce(success).mockResolvedValueOnce(failure).mockRejectedValueOnce(cause);
    const recalculate = observeRecalculation({ execute }, throwingMetrics);
    expect(await recalculate.execute({ now: '' })).toBe(success);
    expect(await recalculate.execute({ now: '' })).toBe(failure);
    await expect(recalculate.execute({ now: '' })).rejects.toBe(cause);
  });

  it('無効時は登録も status sampler のタイマーも作らない', () => {
    vi.useFakeTimers();
    vi.stubEnv('METRICS_PORT', undefined);
    const register = vi.spyOn(Registry.prototype, 'registerMetric');
    const { api } = createApi();
    using metrics = wireMetricsFromEnv('version', vi.fn(), api, NOOP_ERROR_REPORTER);
    metrics.configureBgm({
      playlistUri: config.playlistUri, apiBaseUrl: config.librespotApiUrl,
      status: (): BgmStatusDTO | undefined => undefined, modes: () => undefined,
    });
    expect(register).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
