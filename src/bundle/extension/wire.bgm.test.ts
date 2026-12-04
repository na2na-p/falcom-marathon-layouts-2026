import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  bgmPlayMessage,
  bgmStopMessage,
  bgmNextMessage,
  bgmPrevMessage,
  bgmPlayTrackMessage,
  bgmSetVolumeMessage,
  bgmSetRepeatMessage,
  bgmSetShuffleMessage,
  bgmSetTrackReasonMessage,
} from '@/application/bgm-control-contract';
import { bgmSetBarFrameOnlyMessage } from '@/application/bgm-overlay-frame-contract';
import type { BgmStatusDTO } from '@/application/bgm-playback-read-contract';
import type {
  BgmPlayerGateway,
  BgmPlayerStatus,
} from '@/application/bgm-player-gateway';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import type { AckLike } from '@/bundle/extension/respond';
import { createAckMock, lastAckResponse } from '@/bundle/extension/test-helpers';
import type { WireServerAPILike } from '@/bundle/extension/wire';
import { appError } from '@/domain/shared/app-error';
import { err, ok } from '@/domain/shared/result';
import type { createGoLibrespotEventsClient } from '@/infrastructure/bgm/go-librespot-events-client';
import type { createPcmRelay } from '@/infrastructure/bgm/pcm-relay';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { NOOP_APP_METRICS } from '@/infrastructure/metrics/app-metrics';
import { wireBgmFromEnv } from '@/test/helpers/extension-subsystem-wiring-mocks';
import type { NamedReplicantDeclaration } from '@/test/named-replicant-store';
import { createNamedReplicantCells, createNamedReplicantDeclaration } from '@/test/named-replicant-store';

type GoLibrespotEventsClient =
  ReturnType<typeof createGoLibrespotEventsClient>;

type PcmRelay =
  ReturnType<typeof createPcmRelay>;

const status = (over: Partial<BgmPlayerStatus> = {}): BgmPlayerStatus => ({
  playbackState: 'playing',
  volumePercent: 40,
  nowPlaying: null,
  ...over,
});

const makeGateway = (
  overrides: Partial<BgmPlayerGateway> = {},
): BgmPlayerGateway => ({
  play: vi.fn(() => Promise.resolve(ok(undefined))),
  playFrom: vi.fn(() => Promise.resolve(ok(undefined))),
  resume: vi.fn(() => Promise.resolve(ok(undefined))),
  pause: vi.fn(() => Promise.resolve(ok(undefined))),
  next: vi.fn(() => Promise.resolve(ok(undefined))),
  previous: vi.fn(() => Promise.resolve(ok(undefined))),
  setRepeat: vi.fn(() => Promise.resolve(ok(undefined))),
  setShuffle: vi.fn(() => Promise.resolve(ok(undefined))),
  setVolume: vi.fn(() => Promise.resolve(ok(undefined))),
  fetchStatus: vi.fn(() => Promise.resolve(ok(status()))),
  ...overrides,
});

// 起動しない(start/stop が no-op の)events-client / relay スタブ。
const noopEventsClient = (): GoLibrespotEventsClient => ({
  start: vi.fn(),
  stop: vi.fn(),
  [Symbol.dispose]: vi.fn(),
});
const noopRelay = (): PcmRelay => ({
  start: vi.fn(),
  stop: vi.fn(),
  [Symbol.dispose]: vi.fn(),
});

type HandlerRecord = {
  readonly name: string;
  readonly handler: (data: unknown, ack?: AckLike) => void | Promise<void>;
};

// Mock NodeCG。宣言された replicant を名前ごとに捕捉し、listenFor 登録(name+handler)を記録する。
const createMockApi = (initialBgmStatus?: BgmStatusDTO): {
  readonly api: WireServerAPILike;
  readonly replicant: NamedReplicantDeclaration['read'];
  readonly handlers: () => readonly HandlerRecord[];
  readonly warnSpy: ReturnType<typeof vi.fn>;
} => {
  const declaration = createNamedReplicantDeclaration(createNamedReplicantCells({ bgmStatus: initialBgmStatus }));
  const handlersRef: MutableRef<readonly HandlerRecord[]> = { current: [] };
  const warnSpy = vi.fn();
  const api: WireServerAPILike = {
    Replicant: declaration.declare,
    listenFor: (name, handler) => {
      // eslint-disable-next-line functional/immutable-data -- test 境界: 登録 handler の観察ログ累積
      handlersRef.current = [...handlersRef.current, { name, handler }];
    },
    log: { info: vi.fn(), warn: warnSpy },
  };
  return {
    api,
    replicant: declaration.read,
    handlers: (): readonly HandlerRecord[] => handlersRef.current,
    warnSpy,
  };
};

// ack response(unknown)から error.code を as 無しで取り出す。
const ackErrorCode = (spy: ReturnType<typeof vi.fn>): string | undefined => {
  const resp = lastAckResponse(spy);
  if (typeof resp !== 'object' || resp === null || !('error' in resp)) {
    return undefined;
  }
  const error: unknown = resp.error;
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }
  const code: unknown = error.code;
  return typeof code === 'string' ? code : undefined;
};

const BGM_HANDLER_NAMES = [
  bgmPlayMessage.name,
  bgmStopMessage.name,
  bgmNextMessage.name,
  bgmPrevMessage.name,
  bgmPlayTrackMessage.name,
  bgmSetVolumeMessage.name,
  bgmSetRepeatMessage.name,
  bgmSetShuffleMessage.name,
  bgmSetBarFrameOnlyMessage.name,
  bgmSetTrackReasonMessage.name,
];

describe('BGM の環境設定による配線', () => {
  beforeEach(() => {
    ['BGM_PLAYLIST_URI', 'BGM_LIBRESPOT_API_URL', 'BGM_PCM_PIPE_PATH', 'BGM_PCM_WS_PORT']
      .forEach((name) => vi.stubEnv(name, undefined));
  });

  it('未設定なら不起動とし、playlist だけ設定すれば既定の接続先で起動する', () => {
    const mock = createMockApi();
    const gatewayFactory = vi.fn(() => makeGateway());
    const relayFactory = vi.fn(noopRelay);
    const eventsClientFactory = vi.fn(noopEventsClient);
    const deps = { errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
      gatewayFactory, relayFactory, eventsClientFactory };
    using disabled = wireBgmFromEnv(mock.api, undefined, deps);
    expect(disabled).toBeDefined();
    expect(gatewayFactory).not.toHaveBeenCalled();
    expect(relayFactory).not.toHaveBeenCalled();
    vi.stubEnv('BGM_PLAYLIST_URI', 'spotify:playlist:abc');
    using configured = wireBgmFromEnv(mock.api, undefined, deps);
    expect(configured).toBeDefined();
    expect(gatewayFactory).toHaveBeenCalledExactlyOnceWith('http://go-librespot:3678');
    expect(relayFactory).toHaveBeenCalledWith(expect.objectContaining({ pipePath: '/pipe/bgm.pcm', port: 9091 }));
    expect(eventsClientFactory).toHaveBeenCalledWith(
      expect.objectContaining({ wsUrl: 'ws://go-librespot:3678/events' }),
    );
  });

  it('env の接続先とポートを使い、設定した playlist を再生する', async () => {
    vi.stubEnv('BGM_PLAYLIST_URI', 'spotify:playlist:abc');
    vi.stubEnv('BGM_LIBRESPOT_API_URL', 'http://custom:1234');
    vi.stubEnv('BGM_PCM_PIPE_PATH', '/tmp/x.pcm');
    vi.stubEnv('BGM_PCM_WS_PORT', '9999');
    const mock = createMockApi();
    const gateway = makeGateway();
    const gatewayFactory = vi.fn(() => gateway);
    const relayFactory = vi.fn(noopRelay);
    using subsystem = wireBgmFromEnv(mock.api, undefined, {
      errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
      gatewayFactory, relayFactory, eventsClientFactory: noopEventsClient,
    });
    expect(subsystem).toBeDefined();
    expect(gatewayFactory).toHaveBeenCalledExactlyOnceWith('http://custom:1234');
    expect(relayFactory).toHaveBeenCalledWith(expect.objectContaining({ pipePath: '/tmp/x.pcm', port: 9999 }));
    const handler = mock.handlers().find((entry) => entry.name === bgmPlayMessage.name)?.handler;
    if (handler === undefined) throw new Error('ハンドラがありません');
    const ack = createAckMock();
    await handler({}, ack.ack);
    expect(vi.mocked(gateway.play).mock.calls[0]?.[0]).toBe('spotify:playlist:abc');
  });

  it.each(['abc', '0', '70000', '20.5', '-1'])(
    '不正な BGM_PCM_WS_PORT(%s)では warn を出して BGM を起動しない', (badPort) => {
      vi.stubEnv('BGM_PLAYLIST_URI', 'spotify:playlist:abc');
      vi.stubEnv('BGM_PCM_WS_PORT', badPort);
      const mock = createMockApi();
      const relayFactory = vi.fn(noopRelay);
      using subsystem = wireBgmFromEnv(mock.api, undefined, {
        errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS, relayFactory,
      });
      expect(subsystem).toBeDefined();
      expect(mock.warnSpy).toHaveBeenCalledTimes(1);
      expect(mock.replicant('bgmStatus').value).toMatchObject({ configured: false });
      expect(relayFactory).not.toHaveBeenCalled();
    },
  );
});

describe('wireBgmFromEnv (unconfigured)', () => {
  it('playlistUri 不在でも bgm:* の全 handler を必ず登録し bgmStatus を default にリセットする', () => {
    const mock = createMockApi({
      configured: true,
      connected: true,
      playbackState: 'playing',
      nowPlaying: { trackUri: 'spotify:track:old', trackName: '旧曲', albumName: '旧盤', artistNames: ['X'] },
      volumePercent: 80,
      streamPort: 9999,
    });

    const subsystem = wireBgmFromEnv(mock.api, {
      librespotApiUrl: 'http://go-librespot:3678',
      pcmPipePath: '/pipe/bgm.pcm',
      pcmWsPort: 9091,
    }, { errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS });

    // 一致 handler が無い Message は ack が呼ばれず dashboard が永久 pending になるため、未設定でも登録する。
    expect(mock.handlers().map((h) => h.name)).toEqual(BGM_HANDLER_NAMES);
    expect(mock.replicant('bgmStatus').value).toEqual({
      configured: false, connected: false, playbackState: 'stopped', nowPlaying: null,
      volumePercent: 0, streamPort: 0,
    });
    expect(() => {
      subsystem[Symbol.dispose]();
    }).not.toThrow();
  });

  it('失敗した BGM 操作の ack を警告ログに記録する', async () => {
    const mock = createMockApi();
    wireBgmFromEnv(mock.api, {
      librespotApiUrl: 'http://go-librespot:3678', pcmPipePath: '/pipe/bgm.pcm', pcmWsPort: 9091,
    }, { errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS });
    const entry = mock.handlers().find((handler) => handler.name === bgmSetRepeatMessage.name);
    if (entry === undefined) throw new Error('handler 未登録');
    const ack = createAckMock();
    await entry.handler({ enabled: true }, ack.ack);
    expect(ackErrorCode(ack.spy)).toBe('VALIDATION');
    expect(mock.warnSpy).toHaveBeenCalledWith(expect.stringContaining('message ack error: bgm:setRepeat VALIDATION'));
  });

  it('未設定時でも bgm:setBarFrameOnly は成功し bgmBarFrameOnly Replicant へ書き込む', async () => {
    // 枠だけスイッチは Spotify 経路が死んでいるときにこそ使うため、BGM 未設定でも動作させる。
    const mock = createMockApi();
    wireBgmFromEnv(mock.api, {
      librespotApiUrl: 'http://go-librespot:3678',
      pcmPipePath: '/pipe/bgm.pcm',
      pcmWsPort: 9091,
    }, { errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS });
    const entry = mock
      .handlers()
      .find((h) => h.name === bgmSetBarFrameOnlyMessage.name);
    if (entry === undefined) {
      throw new Error('bgm:setBarFrameOnly handler 未登録');
    }

    const ack = createAckMock();
    await entry.handler({ enabled: true }, ack.ack);

    expect(ackErrorCode(ack.spy)).toBeUndefined();
    expect(mock.replicant('bgmBarFrameOnly').value).toEqual({
      enabled: true,
    });
  });

  it('未設定時でも bgm:setTrackReason は成功し bgmTrackReasons Replicant へ書き込む', async () => {
    const mock = createMockApi();
    wireBgmFromEnv(mock.api, {
      librespotApiUrl: 'http://go-librespot:3678',
      pcmPipePath: '/pipe/bgm.pcm',
      pcmWsPort: 9091,
    }, { errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS });
    const entry = mock.handlers().find((h) => h.name === bgmSetTrackReasonMessage.name);
    if (entry === undefined) throw new Error('bgm:setTrackReason handler 未登録');

    const ack = createAckMock();
    await entry.handler({ trackUri: 'spotify:track:a', reason: '理由' }, ack.ack);

    expect(lastAckResponse(ack.spy)).toEqual({ success: true, data: { applied: true } });
    expect(mock.replicant('bgmTrackReasons').value).toEqual({
      entries: [{ trackUri: 'spotify:track:a', reason: '理由' }],
    });
  });

  it('未設定時に bgm:play を叩くと VALIDATION の ack が返る(永久 pending にならない)', async () => {
    const mock = createMockApi();
    wireBgmFromEnv(mock.api, {
      librespotApiUrl: 'http://go-librespot:3678',
      pcmPipePath: '/pipe/bgm.pcm',
      pcmWsPort: 9091,
    }, { errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS });
    const playEntry = mock
      .handlers()
      .find((h) => h.name === bgmPlayMessage.name);
    if (playEntry === undefined) throw new Error('bgm:play handler 未登録');

    const ack = createAckMock();
    await playEntry.handler({}, ack.ack);

    expect(ack.spy).toHaveBeenCalledTimes(1);
    expect(ackErrorCode(ack.spy)).toBe('VALIDATION');
  });
});

describe('wireBgmFromEnv (sidecar 起動失敗の隔離)', () => {
  it('relay 生成が throw しても wireBgmFromEnv は throw せず handler は登録される(BGM のみ縮退)', () => {
    const mock = createMockApi();
    const gateway = makeGateway();

    const call = (): void => {
      wireBgmFromEnv(
        mock.api,
        {
          playlistUri: 'spotify:playlist:abc',
          librespotApiUrl: 'http://go-librespot:3678',
          pcmPipePath: '/pipe/bgm.pcm',
          pcmWsPort: 9091,
        },
        {
          errorReporter: NOOP_ERROR_REPORTER,
          metrics: NOOP_APP_METRICS,
          gatewayFactory: () => gateway,
          eventsClientFactory: noopEventsClient,
          relayFactory: () => {
            throw new Error('relay 生成失敗(/pipe 不在相当)');
          },
        },
      );
    };

    // extension 全機能を巻き込まない: throw が上位へ伝播しない。
    expect(call).not.toThrow();
    // handler は必ず登録される(sidecar 失敗とは独立)。
    expect(mock.handlers().map((h) => h.name)).toEqual(BGM_HANDLER_NAMES);
    // 縮退の warn を出す。
    expect(mock.warnSpy).toHaveBeenCalled();
  });

  it('正常起動では取得した状態を公開し relay/events-client を開始・終了する', async () => {
    const mock = createMockApi();
    const gateway = makeGateway({
      fetchStatus: vi.fn(() => Promise.resolve(ok(status({
        playbackState: 'paused', volumePercent: 55,
        nowPlaying: { trackUri: 'spotify:track:new', trackName: '新曲', albumName: '新盤', artistNames: ['X'] },
      })))),
    });
    const events = noopEventsClient();
    const relay = noopRelay();

    const subsystem = wireBgmFromEnv(
      mock.api,
      {
        playlistUri: 'spotify:playlist:abc',
        librespotApiUrl: 'http://go-librespot:3678',
        pcmPipePath: '/pipe/bgm.pcm',
        pcmWsPort: 9091,
      },
      {
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        gatewayFactory: () => gateway,
        eventsClientFactory: () => events,
        relayFactory: () => relay,
      },
    );

    await vi.waitFor(() => {
      expect(mock.replicant('bgmStatus').value).toEqual({
        configured: true, connected: false, playbackState: 'paused', volumePercent: 55, streamPort: 9091,
        nowPlaying: { trackUri: 'spotify:track:new', trackName: '新曲', albumName: '新盤', artistNames: ['X'] },
      });
    });
    expect(gateway.fetchStatus).toHaveBeenCalledTimes(1);
    expect(relay.start).toHaveBeenCalledTimes(1);
    expect(events.start).toHaveBeenCalledTimes(1);

    subsystem[Symbol.dispose]();
    expect(events.stop).toHaveBeenCalledTimes(1);
    expect(relay.stop).toHaveBeenCalledTimes(1);
  });

  it('初回状態の取得に失敗しても構成済みの停止状態を公開する', async () => {
    const mock = createMockApi();
    const gateway = makeGateway({
      fetchStatus: vi.fn(() => Promise.resolve(err(appError('EXTERNAL', '接続失敗')))),
    });
    using resources = new DisposableStack();
    resources.use(wireBgmFromEnv(mock.api, {
      playlistUri: 'spotify:playlist:abc', librespotApiUrl: 'http://go-librespot:3678',
      pcmPipePath: '/pipe/bgm.pcm', pcmWsPort: 9091,
    }, {
      errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
      gatewayFactory: () => gateway,
      eventsClientFactory: noopEventsClient,
      relayFactory: noopRelay,
    }));

    await Promise.resolve();

    expect(gateway.fetchStatus).toHaveBeenCalledTimes(1);
    expect(mock.replicant('bgmStatus').value).toEqual({
      configured: true, connected: false, playbackState: 'stopped', nowPlaying: null,
      volumePercent: 0, streamPort: 9091,
    });
  });
});

describe('wireBgmFromEnv (状態の取得とイベントの順序)', () => {
  it('接続時と切断後の再接続時に状態を取得し直す', async () => {
    const mock = createMockApi();
    const fetchStatus = vi.fn<BgmPlayerGateway['fetchStatus']>()
      .mockResolvedValueOnce(ok(status({ playbackState: 'paused', volumePercent: 15 })))
      .mockResolvedValueOnce(ok(status({ playbackState: 'playing', volumePercent: 35 })))
      .mockResolvedValueOnce(ok(status({ playbackState: 'stopped', volumePercent: 65 })));
    const listenerRef: MutableRef<Parameters<typeof createGoLibrespotEventsClient>[0]['listener'] | undefined> = {
      current: undefined,
    };
    using subsystem = wireBgmFromEnv(mock.api, {
      playlistUri: 'spotify:playlist:abc', librespotApiUrl: 'http://go-librespot:3678',
      pcmPipePath: '/pipe/bgm.pcm', pcmWsPort: 9091,
    }, {
      errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
      gatewayFactory: () => makeGateway({ fetchStatus }),
      eventsClientFactory: ({ listener }) => {
        // eslint-disable-next-line functional/immutable-data -- 接続通知は実配線から受け取る
        listenerRef.current = listener;
        return noopEventsClient();
      },
      relayFactory: noopRelay,
    });
    expect(subsystem).toBeDefined();
    await vi.waitFor(() => {
      expect(mock.replicant('bgmStatus').value).toMatchObject({ playbackState: 'paused', volumePercent: 15 });
    });
    const listener = listenerRef.current;
    if (listener === undefined) throw new Error('接続通知の配線がない');

    listener.onConnectedChange(true);
    await vi.waitFor(() => {
      expect(mock.replicant('bgmStatus').value).toMatchObject({
        connected: true, playbackState: 'playing', volumePercent: 35,
      });
    });
    listener.onConnectedChange(false);
    expect(mock.replicant('bgmStatus').value?.connected).toBe(false);
    expect(fetchStatus).toHaveBeenCalledTimes(2);
    listener.onConnectedChange(true);
    await vi.waitFor(() => {
      expect(mock.replicant('bgmStatus').value).toMatchObject({
        connected: true, playbackState: 'stopped', volumePercent: 65,
      });
    });
    expect(fetchStatus).toHaveBeenCalledTimes(3);
  });

  it('状態の取得中に届いた再生イベントを、遅れて届いた取得結果で失わない', async () => {
    const mock = createMockApi();
    const pending = Promise.withResolvers<Awaited<ReturnType<BgmPlayerGateway['fetchStatus']>>>();
    const fetchStatus = vi.fn<BgmPlayerGateway['fetchStatus']>().mockReturnValue(pending.promise);
    const listenerRef: MutableRef<Parameters<typeof createGoLibrespotEventsClient>[0]['listener'] | undefined> = {
      current: undefined,
    };
    using subsystem = wireBgmFromEnv(mock.api, {
      playlistUri: 'spotify:playlist:abc', librespotApiUrl: 'http://go-librespot:3678',
      pcmPipePath: '/pipe/bgm.pcm', pcmWsPort: 9091,
    }, {
      errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
      gatewayFactory: () => makeGateway({ fetchStatus }),
      eventsClientFactory: ({ listener }) => {
        // eslint-disable-next-line functional/immutable-data -- イベントの受け口は実配線から受け取る
        listenerRef.current = listener;
        return noopEventsClient();
      },
      relayFactory: noopRelay,
    });
    expect(subsystem).toBeDefined();
    const listener = listenerRef.current;
    if (listener === undefined) throw new Error('イベントの受け口の配線がない');

    listener.onEvent({ playbackState: 'playing' });
    pending.resolve(ok(status({ playbackState: 'stopped', volumePercent: 40 })));

    await vi.waitFor(() => {
      expect(mock.replicant('bgmStatus').value).toMatchObject({ volumePercent: 40 });
    });
    expect(mock.replicant('bgmStatus').value).toMatchObject({ playbackState: 'playing', volumePercent: 40 });
  });

  it.each([
    { order: '先に完了', olderFirst: true },
    { order: '後に完了', olderFirst: false },
  ])('取得が重なったら接続時の取得結果だけを採用する(起動時の取得が$order)', async ({ olderFirst }) => {
    const mock = createMockApi();
    type Fetched = Awaited<ReturnType<BgmPlayerGateway['fetchStatus']>>;
    const atStart = Promise.withResolvers<Fetched>();
    const atConnect = Promise.withResolvers<Fetched>();
    const fetchStatus = vi.fn<BgmPlayerGateway['fetchStatus']>()
      .mockReturnValueOnce(atStart.promise)
      .mockReturnValueOnce(atConnect.promise);
    const listenerRef: MutableRef<Parameters<typeof createGoLibrespotEventsClient>[0]['listener'] | undefined> = {
      current: undefined,
    };
    using subsystem = wireBgmFromEnv(mock.api, {
      playlistUri: 'spotify:playlist:abc', librespotApiUrl: 'http://go-librespot:3678',
      pcmPipePath: '/pipe/bgm.pcm', pcmWsPort: 9091,
    }, {
      errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
      gatewayFactory: () => makeGateway({ fetchStatus }),
      eventsClientFactory: ({ listener }) => {
        // eslint-disable-next-line functional/immutable-data -- 接続通知は実配線から受け取る
        listenerRef.current = listener;
        return noopEventsClient();
      },
      relayFactory: noopRelay,
    });
    expect(subsystem).toBeDefined();
    const listener = listenerRef.current;
    if (listener === undefined) throw new Error('接続通知の配線がない');
    listener.onConnectedChange(true);
    expect(fetchStatus).toHaveBeenCalledTimes(2);
    const older = ok(status({ playbackState: 'paused', volumePercent: 11 }));
    const newer = ok(status({ playbackState: 'playing', volumePercent: 22 }));
    const settle = async (): Promise<void> => {
      await new Promise<void>((resolve) => { setImmediate(resolve); });
    };

    if (olderFirst) {
      atStart.resolve(older);
      await settle();
      expect(mock.replicant('bgmStatus').value).toMatchObject({ playbackState: 'stopped', volumePercent: 0 });
      atConnect.resolve(newer);
    } else {
      atConnect.resolve(newer);
      await settle();
      atStart.resolve(older);
    }
    await settle();

    expect(mock.replicant('bgmStatus').value).toMatchObject({
      connected: true, playbackState: 'playing', volumePercent: 22,
    });
  });
});
