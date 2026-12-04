import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  bgmNextMessage,
  bgmPlayMessage,
  bgmPlayTrackMessage,
  bgmPrevMessage,
  bgmSetRepeatMessage,
  bgmSetShuffleMessage,
  bgmSetTrackReasonMessage,
  bgmSetVolumeMessage,
  bgmStopMessage,
} from '@/application/bgm-control-contract';
import { bgmSetBarFrameOnlyMessage } from '@/application/bgm-overlay-frame-contract';
import type { BgmPlayerGateway } from '@/application/bgm-player-gateway';
import { spotifyBeginAuthMessage } from '@/application/spotify-authorization-contract';
import type { SpotifyLinkDTO } from '@/application/spotify-link-read-contract';
import {
  spotifyCommitPlaylistMessage,
  spotifyFetchPlaylistMessage,
  spotifySearchTracksMessage,
} from '@/application/spotify-playlist-contract';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import type { AckLike } from '@/bundle/extension/respond';
import { createAckMock, lastAckResponse } from '@/bundle/extension/test-helpers';
import type { wireSpotifyFromEnv as wireSpotifyFromEnvContract,
  WireServerAPILike } from '@/bundle/extension/wire';
import { appError } from '@/domain/shared/app-error';
import { err, ok } from '@/domain/shared/result';
import type { createGoLibrespotEventsClient } from '@/infrastructure/bgm/go-librespot-events-client';
import type { createPcmRelay } from '@/infrastructure/bgm/pcm-relay';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { NOOP_APP_METRICS } from '@/infrastructure/metrics/app-metrics';
import type {
  SpotifyTokenSnapshot,
  SpotifyTokenStore,
} from '@/infrastructure/spotify/spotify-token-store';
import type {
  createSpotifyWebApiGateway as createSpotifyWebApiGatewayContract,
} from '@/infrastructure/spotify/spotify-web-api-gateway';
import { wireBgmFromEnv, wireSpotifyFromEnv } from '@/test/helpers/extension-subsystem-wiring-mocks';
import type { SpotifyHttpFetch } from '@/test/helpers/spotify-gateway-mocks';
import { createSpotifyWebApiGateway } from '@/test/helpers/spotify-gateway-mocks';
import type { NamedReplicantDeclaration } from '@/test/named-replicant-store';
import { createNamedReplicantCells, createNamedReplicantDeclaration } from '@/test/named-replicant-store';

type GoLibrespotEventsClient =
  ReturnType<typeof createGoLibrespotEventsClient>;

type PcmRelay =
  ReturnType<typeof createPcmRelay>;

type SpotifyWebApiGateway =
  ReturnType<typeof createSpotifyWebApiGatewayContract>;

type SpotifyMountLike =
  NonNullable<Parameters<typeof wireSpotifyFromEnvContract>[1]['mount']>;

type SpotifyHttpResponseLike =
  Awaited<ReturnType<SpotifyHttpFetch>>;

const CLIENT_ID = 'fake-client-id';
const TOKEN_STORE_PATH = '/db/spotify-tokens.json';

const SNAPSHOT: SpotifyTokenSnapshot = {
  accessToken: 'fake-access-token',
  accessTokenExpiresAt: '2026-07-25T13:00:00.000Z',
  refreshToken: 'fake-refresh-token',
  authorizedAt: '2026-07-25T12:00:00.000Z',
};

type HandlerRecord = {
  readonly name: string;
  readonly handler: (data: unknown, ack?: AckLike) => void | Promise<void>;
};

// Mock NodeCG。名前ごとに同一 Replicant を返し、listenFor 登録を記録する。
const createMockApi = (): {
  readonly api: WireServerAPILike;
  readonly replicant: NamedReplicantDeclaration['read'];
  readonly declaredNames: () => readonly string[];
  readonly handlers: () => readonly HandlerRecord[];
  readonly warnSpy: ReturnType<typeof vi.fn>;
} => {
  const declaration = createNamedReplicantDeclaration(createNamedReplicantCells({}));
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
    declaredNames: (): readonly string[] => declaration.calls.mock.calls.map(([name]) => name),
    handlers: (): readonly HandlerRecord[] => handlersRef.current,
    warnSpy,
  };
};

const buildTokenStore = (
  initial: SpotifyTokenSnapshot | undefined,
): SpotifyTokenStore => ({
  load: () => Promise.resolve(initial),
  save: () => Promise.resolve(ok(undefined)),
  clear: () => Promise.resolve(ok(undefined)),
});

const buildGateway = (): SpotifyWebApiGateway => ({
  [Symbol.dispose]: (): void => undefined,
  dismissAuthorization: (): void => undefined,
  restoreConnection: () => Promise.resolve({ connected: false, authorizedAt: '', expiresAt: '' }),
  beginAuthorization: vi.fn(() =>
    Promise.resolve(ok({ authorizeUrl: 'https://accounts.spotify.com/authorize', state: 's' })),
  ),
  pendingAuthorizationState: vi.fn(() => undefined),
  completeAuthorization: vi.fn(() => Promise.resolve(ok(undefined))),
  fetchPlaylist: vi.fn(() => Promise.resolve(err(appError('EXTERNAL', '未使用')))),
  searchTracks: vi.fn(() => Promise.resolve(err(appError('EXTERNAL', '未使用')))),
  commitPlaylist: vi.fn(() => Promise.resolve(err(appError('EXTERNAL', '未使用')))),
});

const SPOTIFY_HANDLER_NAMES = [
  spotifyBeginAuthMessage.name,
  spotifyFetchPlaylistMessage.name,
  spotifySearchTracksMessage.name,
  spotifyCommitPlaylistMessage.name,
];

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

const waitForSpotifyLinkPublication = async (mock: ReturnType<typeof createMockApi>): Promise<void> => {
  await vi.waitFor((): void => { expect(mock.replicant('spotifyLink').value).toBeDefined(); });
};

describe('Spotify の環境設定による配線', () => {
  beforeEach(() => {
    ['SPOTIFY_CLIENT_ID', 'SPOTIFY_TOKEN_STORE_PATH', 'BGM_PLAYLIST_URI']
      .forEach((name) => vi.stubEnv(name, undefined));
  });

  it.each([undefined, ''])('client ID が未設定または空(%s)なら不起動とし、既定の保存先を使う', (clientId) => {
    vi.stubEnv('SPOTIFY_CLIENT_ID', clientId);
    const mock = createMockApi();
    const tokenStoreFactory = vi.fn(() => buildTokenStore(undefined));
    const gatewayFactory = vi.fn(buildGateway);
    using subsystem = wireSpotifyFromEnv(mock.api, {
      errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
    }, undefined, { tokenStoreFactory, gatewayFactory });
    expect(subsystem).toBeDefined();
    expect(tokenStoreFactory.mock.calls).toHaveLength(1);
    expect(vi.mocked(tokenStoreFactory).mock.calls[0]).toEqual([
      '/opt/nodecg/db/spotify-tokens.json', { errorReporter: NOOP_ERROR_REPORTER },
    ]);
    expect(gatewayFactory).not.toHaveBeenCalled();
  });

  it('env の client ID と保存先を使い、BGM_PLAYLIST_URI の対象プレイリストを取得する', async () => {
    vi.stubEnv('SPOTIFY_CLIENT_ID', CLIENT_ID);
    vi.stubEnv('SPOTIFY_TOKEN_STORE_PATH', TOKEN_STORE_PATH);
    vi.stubEnv('BGM_PLAYLIST_URI', 'spotify:playlist:0000fakePlaylistId');
    const mock = createMockApi();
    const gateway = buildGateway();
    const tokenStoreFactory = vi.fn(() => buildTokenStore(undefined));
    const gatewayFactory = vi.fn(() => gateway);
    using subsystem = wireSpotifyFromEnv(mock.api, {
      errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
    }, undefined, { tokenStoreFactory, gatewayFactory });
    expect(subsystem).toBeDefined();
    expect(tokenStoreFactory.mock.calls).toHaveLength(1);
    expect(vi.mocked(tokenStoreFactory).mock.calls[0]).toEqual([
      TOKEN_STORE_PATH, { errorReporter: NOOP_ERROR_REPORTER },
    ]);
    expect(gatewayFactory).toHaveBeenCalledWith(expect.objectContaining({ clientId: CLIENT_ID }));
    const handler = mock.handlers().find((entry) => entry.name === spotifyFetchPlaylistMessage.name)?.handler;
    if (handler === undefined) throw new Error('ハンドラがありません');
    const ack = createAckMock();
    await handler({}, ack.ack);
    expect(gateway.fetchPlaylist).toHaveBeenCalledExactlyOnceWith('0000fakePlaylistId');
  });
});

describe('wireSpotifyFromEnv (unconfigured)', () => {
  it('client_id 不在でも 4 handler を必ず登録し spotifyLink を default にリセットする', () => {
    const mock = createMockApi();

    wireSpotifyFromEnv(mock.api, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
    }, { tokenStorePath: TOKEN_STORE_PATH });

    expect(mock.handlers().map((entry) => entry.name)).toEqual(
      SPOTIFY_HANDLER_NAMES,
    );
    expect(mock.replicant('spotifyLink').value).toEqual({
      configured: false, connected: false, authorizedAt: '', expiresAt: '', pendingAuth: false, lastError: '',
    });
  });

  it('未設定時に spotify:fetchPlaylist を叩くと VALIDATION の ack が返る(永久 pending にならない)', async () => {
    const mock = createMockApi();
    wireSpotifyFromEnv(mock.api, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
    }, { tokenStorePath: TOKEN_STORE_PATH });
    const entry = mock
      .handlers()
      .find((handler) => handler.name === spotifyFetchPlaylistMessage.name);
    if (entry === undefined) throw new Error('spotify:fetchPlaylist handler 未登録');

    const ack = createAckMock();
    await entry.handler({}, ack.ack);

    expect(ackErrorCode(ack.spy)).toBe('VALIDATION');
  });

  it('確定の失敗をログに記録する', async () => {
    const mock = createMockApi();
    wireSpotifyFromEnv(mock.api, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
    }, { tokenStorePath: TOKEN_STORE_PATH });
    const entry = mock
      .handlers()
      .find(
        (handler) => handler.name === spotifyCommitPlaylistMessage.name,
      );
    if (entry === undefined) throw new Error('handler 未登録');
    const ack = createAckMock();

    await entry.handler({}, ack.ack);

    expect(ackErrorCode(ack.spy)).toBe('VALIDATION');
    expect(mock.warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('spotify:commitPlaylist VALIDATION'),
    );
  });

  it('未設定時はコールバックを mount しない', () => {
    const mock = createMockApi();
    const mount = vi.fn<SpotifyMountLike>();

    wireSpotifyFromEnv(mock.api, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
      mount,
    }, { tokenStorePath: TOKEN_STORE_PATH });

    expect(mount).not.toHaveBeenCalled();
  });
});

describe('wireSpotifyFromEnv (configured)', () => {
  it('古い認可の交換完了は新しく開始した認可の待機表示を解除しない', async () => {
    const mock = createMockApi();
    const tokenResponse = Promise.withResolvers<SpotifyHttpResponseLike>();
    const created = Promise.withResolvers<SpotifyWebApiGateway>();
    using subsystem = wireSpotifyFromEnv(mock.api, {
      errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
    }, { clientId: CLIENT_ID, tokenStorePath: TOKEN_STORE_PATH }, {
      tokenStoreFactory: () => buildTokenStore(undefined),
      gatewayFactory: (deps) => {
        const gateway = createSpotifyWebApiGateway({ ...deps, httpFetch: () => tokenResponse.promise });
        created.resolve(gateway);
        return gateway;
      },
    });
    expect(subsystem).toBeDefined();
    const gateway = await created.promise;
    await waitForSpotifyLinkPublication(mock);
    const first = await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');
    if (!first.success) throw new Error('テスト前提崩れ');
    const completion = gateway.completeAuthorization('fake-code', first.data.state);
    const second = await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');
    if (!second.success) throw new Error('テスト前提崩れ');

    tokenResponse.resolve({
      ok: true, status: 200, headers: { get: () => null },
      json: () => Promise.resolve({
        access_token: 'fake-access', refresh_token: 'fake-refresh', expires_in: 3600,
      }),
    });
    await completion;

    expect(gateway.pendingAuthorizationState()).toBe(second.data.state);
    expect(mock.replicant('spotifyLink').value).toMatchObject({ connected: true, pendingAuth: true });
  });

  it('確定時の競合ログにスナップショットと最初の差分位置を記録する', async () => {
    const mock = createMockApi();
    wireSpotifyFromEnv(mock.api, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
    }, {
      clientId: CLIENT_ID,
      tokenStorePath: TOKEN_STORE_PATH,
      playlistUri: 'spotify:playlist:0000fakePlaylistId',
    }, {
      tokenStoreFactory: () => buildTokenStore(SNAPSHOT),
      gatewayFactory: (deps) => createSpotifyWebApiGateway({
        ...deps,
        nowMs: () => Date.parse('2026-07-25T12:00:00.000Z'),
        httpFetch: (url) => Promise.resolve({
          ok: true,
          status: 200,
          json: (): Promise<unknown> => Promise.resolve(url.includes('/items?')
            ? { total: 2, items: [
              { item: { uri: 'spotify:track:first', name: '曲1' } },
              { item: { uri: 'spotify:track:changed', name: '曲2' } },
            ] }
            : { name: 'test', snapshot_id: 'head-snapshot' }),
          headers: { get: (): string | null => null },
        }),
      }),
    });
    const entry = mock.handlers().find(
      (handler) => handler.name === spotifyCommitPlaylistMessage.name,
    );
    if (entry === undefined) throw new Error('handler 未登録');
    const ack = createAckMock();

    await entry.handler({
      expectedSnapshotId: 'expected-snapshot',
      expectedTrackUris: ['spotify:track:first', 'spotify:track:original'],
      trackUris: [],
    }, ack.ack);

    expect(ackErrorCode(ack.spy)).toBe('CONFLICT');
    expect(mock.warnSpy).toHaveBeenCalledWith(expect.stringContaining(
      'expectedSnapshotId=expected-snapshot headSnapshotId=head-snapshot ' +
        'expectedCount=2 latestCount=2 firstDifferingIndex=1',
    ));
    expect(JSON.stringify(mock.warnSpy.mock.calls)).not.toContain('spotify:track:');
  });

  it('通信例外の秘密値を伏せて原因をログに記録する', async () => {
    const mock = createMockApi();
    wireSpotifyFromEnv(mock.api, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
    }, {
      clientId: CLIENT_ID,
      tokenStorePath: TOKEN_STORE_PATH,
      playlistUri: 'spotify:playlist:0000fakePlaylistId',
    }, {
      tokenStoreFactory: () => buildTokenStore(SNAPSHOT),
      gatewayFactory: (deps) => createSpotifyWebApiGateway({
        ...deps,
        nowMs: () => Date.parse('2026-07-25T12:00:00.000Z'),
        httpFetch: () => Promise.reject(new TypeError(
          `invalid authorization Bearer ${SNAPSHOT.accessToken} https://example.test/?token=${SNAPSHOT.accessToken}`,
          { cause: { code: 'ECONNRESET' } },
        )),
      }),
    });
    const entry = mock.handlers().find(
      (handler) => handler.name === spotifyCommitPlaylistMessage.name,
    );
    if (entry === undefined) throw new Error('handler 未登録');
    const ack = createAckMock();

    await entry.handler({ expectedSnapshotId: 's', expectedTrackUris: [], trackUris: [] }, ack.ack);

    expect(ackErrorCode(ack.spy)).toBe('EXTERNAL');
    expect(mock.warnSpy).toHaveBeenCalledWith(expect.stringContaining('spotify:commitPlaylist EXTERNAL'));
    expect(JSON.stringify(mock.warnSpy.mock.calls)).not.toContain(SNAPSHOT.accessToken);
    expect(JSON.stringify(mock.warnSpy.mock.calls)).not.toContain('https://example.test');
    expect(JSON.stringify(mock.warnSpy.mock.calls)).toContain('TypeError: ECONNRESET');
  });

  it.each([
    {
      message: 'プレイリストを編集する権限がありません',
      loggedMessage: 'プレイリストを編集する権限がありません',
    },
    {
      message: 'x'.repeat(210),
      loggedMessage: 'x'.repeat(200),
    },
  ])('Spotify の確定失敗のステータスと長さを制限した原因をログに記録する: $message', async ({ message, loggedMessage }) => {
    const mock = createMockApi();
    wireSpotifyFromEnv(mock.api, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
    }, {
      clientId: CLIENT_ID,
      tokenStorePath: TOKEN_STORE_PATH,
      playlistUri: 'spotify:playlist:0000fakePlaylistId',
    }, {
      tokenStoreFactory: () => buildTokenStore(SNAPSHOT),
      gatewayFactory: (deps) => createSpotifyWebApiGateway({
        ...deps,
        nowMs: () => Date.parse('2026-07-25T12:00:00.000Z'),
        httpFetch: (_url, init) => Promise.resolve(init?.method === 'PUT'
          ? { ok: false, status: 403, json: (): Promise<unknown> => Promise.resolve({ error: { status: 403, message } }), headers: { get: (): string | null => null } }
          : { ok: true, status: 200, json: (): Promise<unknown> => Promise.resolve({ name: 'test', snapshot_id: 's', items: { total: 0 } }), headers: { get: (): string | null => null } }),
      }),
    });
    const entry = mock.handlers().find(
      (handler) => handler.name === spotifyCommitPlaylistMessage.name,
    );
    if (entry === undefined) throw new Error('handler 未登録');
    const ack = createAckMock();

    await entry.handler({ expectedSnapshotId: 's', expectedTrackUris: [], trackUris: [] }, ack.ack);

    expect(ackErrorCode(ack.spy)).toBe('EXTERNAL');
    expect(mock.warnSpy).toHaveBeenCalledWith(expect.stringContaining('プレイリストの保存に失敗しました(Spotify が status 403 を返しました)'));
    expect(mock.warnSpy).toHaveBeenCalledWith(expect.stringContaining(`(cause: Spotify status 403: ${loggedMessage})`));
  });

  it('コールバックを /spotify/callback に mount し、トークンから接続状態を復元する', async () => {
    const mock = createMockApi();
    const mount = vi.fn<SpotifyMountLike>();

    wireSpotifyFromEnv(
      mock.api,
      {
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        mount,
      },
      {
        clientId: CLIENT_ID,
        tokenStorePath: TOKEN_STORE_PATH,
        playlistUri: 'spotify:playlist:0000fakePlaylistId',
      },
      {
        tokenStoreFactory: () => buildTokenStore(SNAPSHOT),
        gatewayFactory: (deps) => createSpotifyWebApiGateway({
          ...deps, nowMs: () => Date.parse('2026-07-25T12:00:00.000Z'),
        }),
      },
    );
    await waitForSpotifyLinkPublication(mock);

    expect(mount).toHaveBeenCalledTimes(1);
    expect(mount.mock.calls[0]?.[0]).toBe('/spotify/callback');
    const value: unknown = mock.replicant('spotifyLink').value;
    expect(value).toEqual({
      configured: true,
      connected: true,
      authorizedAt: '2026-07-25T12:00:00.000Z',
      expiresAt: '2027-01-25T12:00:00.000Z',
      pendingAuth: false,
      lastError: '',
    } satisfies SpotifyLinkDTO);
  });

  it('トークンが無ければ configured:true・未接続で発行する', async () => {
    const mock = createMockApi();

    wireSpotifyFromEnv(
      mock.api,
      {
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        mount: vi.fn<SpotifyMountLike>(),
      },
      { clientId: CLIENT_ID, tokenStorePath: TOKEN_STORE_PATH },
      {
        tokenStoreFactory: () => buildTokenStore(undefined),
        gatewayFactory: buildGateway,
      },
    );
    await waitForSpotifyLinkPublication(mock);

    expect(mock.replicant('spotifyLink').value).toEqual({
      configured: true, connected: false, authorizedAt: '', expiresAt: '', pendingAuth: false, lastError: '',
    });
  });

  it('mount 登録が throw しても wireSpotifyFromEnv は throw せず handler は登録される(連携のみ縮退)', () => {
    const mock = createMockApi();

    const call = (): void => {
      wireSpotifyFromEnv(
        mock.api,
        {
          errorReporter: NOOP_ERROR_REPORTER,
          metrics: NOOP_APP_METRICS,
          mount: () => {
            throw new Error('mount 登録失敗');
          },
        },
        { clientId: CLIENT_ID, tokenStorePath: TOKEN_STORE_PATH },
        {
          tokenStoreFactory: () => buildTokenStore(undefined),
          gatewayFactory: buildGateway,
        },
      );
    };

    expect(call).not.toThrow();
    expect(mock.handlers().map((entry) => entry.name)).toEqual(
      SPOTIFY_HANDLER_NAMES,
    );
    expect(mock.warnSpy).toHaveBeenCalled();
  });
});

describe('BGM 再生系への非干渉', () => {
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
  const bgmGateway = (): BgmPlayerGateway => ({
    play: vi.fn(() => Promise.resolve(ok(undefined))),
    playFrom: vi.fn(() => Promise.resolve(ok(undefined))),
    resume: vi.fn(() => Promise.resolve(ok(undefined))),
    pause: vi.fn(() => Promise.resolve(ok(undefined))),
    next: vi.fn(() => Promise.resolve(ok(undefined))),
    previous: vi.fn(() => Promise.resolve(ok(undefined))),
    setRepeat: vi.fn(() => Promise.resolve(ok(undefined))),
    setShuffle: vi.fn(() => Promise.resolve(ok(undefined))),
    setVolume: vi.fn(() => Promise.resolve(ok(undefined))),
    fetchStatus: vi.fn(() =>
      Promise.resolve(
        ok({
          playbackState: 'playing' as const,
          volumePercent: 40,
          nowPlaying: null,
        }),
      ),
    ),
  });

  it('Spotify 連携を組んでも bgm:* の全 handler と bgmStatus は影響を受けない', async () => {
    const mock = createMockApi();

    const subsystem = wireBgmFromEnv(
      mock.api,
      {
        playlistUri: 'spotify:playlist:0000fakePlaylistId',
        librespotApiUrl: 'http://go-librespot:3678',
        pcmPipePath: '/pipe/bgm.pcm',
        pcmWsPort: 9091,
      },
      {
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        gatewayFactory: bgmGateway,
        eventsClientFactory: noopEventsClient,
        relayFactory: noopRelay,
      },
    );
    wireSpotifyFromEnv(
      mock.api,
      {
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        mount: vi.fn<SpotifyMountLike>(),
      },
      {
        clientId: CLIENT_ID,
        tokenStorePath: TOKEN_STORE_PATH,
        playlistUri: 'spotify:playlist:0000fakePlaylistId',
      },
      {
        tokenStoreFactory: () => buildTokenStore(SNAPSHOT),
        gatewayFactory: buildGateway,
      },
    );
    await waitForSpotifyLinkPublication(mock);

    // bgm:* と spotify:* は名前空間ごとに独立して登録される。
    expect(mock.handlers().map((entry) => entry.name)).toEqual([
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
      ...SPOTIFY_HANDLER_NAMES,
    ]);
    // 再生系の Replicant は Spotify 連携では触らない(逆も同様)。
    expect(mock.replicant('bgmStatus').value).toEqual({
      configured: true,
      connected: false,
      playbackState: 'playing',
      nowPlaying: null,
      volumePercent: 40,
      streamPort: 9091,
    });
    expect(mock.declaredNames()).toEqual([
      'bgmStatus',
      'bgmPlaybackModes',
      'bgmBarFrameOnly',
      'bgmTrackReasons',
      'spotifyLink',
    ]);

    subsystem[Symbol.dispose]();
  });
});
