import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BeginSpotifyAuthorizationUseCase } from '@/application/begin-spotify-authorization-use-case';
import type { SpotifyPlaylistViewDTO } from '@/application/spotify-playlist-contract';
import {
  createSpotifyBeginAuthHandler as bindSpotifyBeginAuthHandler,
  createSpotifyCommitPlaylistHandler,
  createSpotifyFetchPlaylistHandler,
  createSpotifySearchTracksHandler,
} from '@/bundle/extension/handlers/spotify-handlers';
import { readAckResult, createAckMock, lastAckResponse } from '@/bundle/extension/test-helpers';
import { appError, appErrorWithDetails } from '@/domain/shared/app-error';
import { err, ok } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import type { createSpotifyWebApiGateway } from '@/infrastructure/spotify/spotify-web-api-gateway';


type SpotifyWebApiGateway =
  ReturnType<typeof createSpotifyWebApiGateway>;

type SpotifyHandlerDeps =
  Parameters<typeof createSpotifyFetchPlaylistHandler>[0];

const CLIENT_ID = 'fake-client-id';
const PLAYLIST_ID = '0000fakePlaylistId';

const PLAYLIST: SpotifyPlaylistViewDTO = {
  name: '架空プレイリスト',
  snapshotId: 'snapshot-1',
  totalCount: 1,
  items: [
    {
      trackUri: 'spotify:track:0000000000000000000001',
      trackName: '架空曲',
      artistNames: ['架空アーティスト'],
      albumName: '架空アルバム',
    },
  ],
};

const buildGateway = (
  overrides: Partial<SpotifyWebApiGateway> = {},
): SpotifyWebApiGateway => ({
  [Symbol.dispose]: (): void => undefined,
  dismissAuthorization: (): void => undefined,
  restoreConnection: () => Promise.resolve({ connected: false, authorizedAt: '', expiresAt: '' }),
  beginAuthorization: vi.fn(() =>
    Promise.resolve(
      ok({
        authorizeUrl: 'https://accounts.spotify.com/authorize?state=fake-state',
        state: 'fake-state',
      }),
    ),
  ),
  pendingAuthorizationState: vi.fn(() => 'fake-state'),
  completeAuthorization: vi.fn(() => Promise.resolve(ok(undefined))),
  fetchPlaylist: vi.fn(() => Promise.resolve(ok(PLAYLIST))),
  searchTracks: vi.fn(() => Promise.resolve(ok(PLAYLIST.items))),
  commitPlaylist: vi.fn(() => Promise.resolve(ok({ snapshotId: 'snapshot-2' }))),
  ...overrides,
});

// ack response(unknown)から error.code / data を as 無しで取り出す。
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

const ackData = (spy: ReturnType<typeof vi.fn>): unknown => {
  const resp = lastAckResponse(spy);
  if (typeof resp !== 'object' || resp === null || !('data' in resp)) {
    return undefined;
  }
  return resp.data;
};

describe('spotify:* handlers (未設定ガード)', () => {
  it('client_id 未設定なら 4 handler すべてが VALIDATION を返す(永久 pending にならない)', async () => {
    const deps = { errorReporter: NOOP_ERROR_REPORTER, gateway: buildGateway(), playlistId: PLAYLIST_ID };
    const handlers = [
      { handler: createSpotifyBeginAuthHandler(deps), payload: { origin: 'http://127.0.0.1:9090' } },
      { handler: createSpotifyFetchPlaylistHandler(deps), payload: {} },
      { handler: createSpotifySearchTracksHandler(deps), payload: { query: '曲名' } },
      { handler: createSpotifyCommitPlaylistHandler(deps), payload: {
        expectedSnapshotId: 'snapshot-1', expectedTrackUris: [], trackUris: [],
      } },
    ];

    const codes = await Promise.all(
      handlers.map(async ({ handler, payload }) => {
        const ack = createAckMock();
        await handler(payload, ack.ack);
        const result = readAckResult(ack.spy);
        if (result.success) throw new Error('未設定を受理しました');
        expect(result.error.message).toContain('SPOTIFY_CLIENT_ID');
        return ackErrorCode(ack.spy);
      }),
    );

    expect(codes).toEqual([
      'VALIDATION',
      'VALIDATION',
      'VALIDATION',
      'VALIDATION',
    ]);
    expect(deps.gateway.beginAuthorization).not.toHaveBeenCalled();
    expect(deps.gateway.fetchPlaylist).not.toHaveBeenCalled();
    expect(deps.gateway.searchTracks).not.toHaveBeenCalled();
    expect(deps.gateway.commitPlaylist).not.toHaveBeenCalled();
  });

  it('プレイリスト未設定(BGM_PLAYLIST_URI 不在)なら一覧取得と保存は VALIDATION を返す', async () => {
    const deps = {
      errorReporter: NOOP_ERROR_REPORTER,
      gateway: buildGateway(),
      clientId: CLIENT_ID,
    };

    const fetchAck = createAckMock();
    await createSpotifyFetchPlaylistHandler(deps)({}, fetchAck.ack);
    const commitAck = createAckMock();
    await createSpotifyCommitPlaylistHandler(deps)(
      { expectedSnapshotId: 'snapshot-1', expectedTrackUris: [], trackUris: [] },
      commitAck.ack,
    );

    expect(ackErrorCode(fetchAck.spy)).toBe('VALIDATION');
    expect(ackErrorCode(commitAck.spy)).toBe('VALIDATION');
    for (const { spy } of [fetchAck, commitAck]) {
      const result = readAckResult(spy);
      if (result.success) throw new Error('未設定を受理しました');
      expect(result.error.message).toContain('BGM_PLAYLIST_URI');
    }
    expect(deps.gateway.fetchPlaylist).not.toHaveBeenCalled();
    expect(deps.gateway.commitPlaylist).not.toHaveBeenCalled();
  });
});

describe('spotify:beginAuth', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('origin の localhost を 127.0.0.1 に正規化した redirect URI で認可を開始する', async () => {
    const gateway = buildGateway();
    const handler = createSpotifyBeginAuthHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      gateway,
      clientId: CLIENT_ID,
    });
    const ack = createAckMock();

    await handler({ origin: 'http://localhost:9090' }, ack.ack);

    expect(gateway.beginAuthorization).toHaveBeenCalledWith(
      'http://127.0.0.1:9090/spotify/callback',
    );
    expect(ackData(ack.spy)).toEqual({
      authorizeUrl: 'https://accounts.spotify.com/authorize?state=fake-state',
    });
  });

  it('origin が URL として解釈できなければ VALIDATION を返す', async () => {
    const gateway = buildGateway();
    const handler = createSpotifyBeginAuthHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      gateway,
      clientId: CLIENT_ID,
    });
    const ack = createAckMock();

    await handler({ origin: 'ぬるぽ' }, ack.ack);

    expect(ackErrorCode(ack.spy)).toBe('VALIDATION');
    expect(gateway.beginAuthorization).not.toHaveBeenCalled();
  });

  it('origin が欠けた payload は VALIDATION を返す', async () => {
    const handler = createSpotifyBeginAuthHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      gateway: buildGateway(),
      clientId: CLIENT_ID,
    });
    const ack = createAckMock();

    await handler({}, ack.ack);

    expect(ackErrorCode(ack.spy)).toBe('VALIDATION');
  });

  it('認可開始の EXTERNAL を ack へ返す', async () => {
    const handler = createSpotifyBeginAuthHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      gateway: buildGateway({
        [Symbol.dispose]: (): void => undefined,
        dismissAuthorization: (): void => undefined,
        restoreConnection: () => Promise.resolve({ connected: false, authorizedAt: '', expiresAt: '' }),
        beginAuthorization: vi.fn(() =>
          Promise.resolve(err(appError('EXTERNAL', '失敗'))),
        ),
      }),
      clientId: CLIENT_ID,
    });
    const ack = createAckMock();

    await handler({ origin: 'http://127.0.0.1:9090' }, ack.ack);

    expect(ackErrorCode(ack.spy)).toBe('EXTERNAL');
  });
});

describe('spotify:fetchPlaylist / spotify:searchTracks', () => {
  it('一覧取得は設定プレイリストの結果を ack で返す', async () => {
    const gateway = buildGateway();
    const handler = createSpotifyFetchPlaylistHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      gateway,
      clientId: CLIENT_ID,
      playlistId: PLAYLIST_ID,
    });
    const ack = createAckMock();

    await handler({}, ack.ack);

    expect(gateway.fetchPlaylist).toHaveBeenCalledWith(PLAYLIST_ID);
    expect(ackData(ack.spy)).toEqual(PLAYLIST);
  });

  it('検索は 1..100 文字の検索語を要求する', async () => {
    const gateway = buildGateway();
    const handler = createSpotifySearchTracksHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      gateway,
      clientId: CLIENT_ID,
    });

    const emptyAck = createAckMock();
    await handler({ query: '' }, emptyAck.ack);
    const longAck = createAckMock();
    await handler({ query: 'あ'.repeat(101) }, longAck.ack);
    const okAck = createAckMock();
    await handler({ query: '架空曲' }, okAck.ack);

    expect(ackErrorCode(emptyAck.spy)).toBe('VALIDATION');
    expect(ackErrorCode(longAck.spy)).toBe('VALIDATION');
    expect(gateway.searchTracks).toHaveBeenCalledExactlyOnceWith('架空曲');
    expect(ackData(okAck.spy)).toEqual(PLAYLIST.items);
  });
});

describe('spotify:commitPlaylist', () => {
  it('payload を検証して gateway へ渡し新しい snapshot を ack で返す', async () => {
    const gateway = buildGateway();
    const handler = createSpotifyCommitPlaylistHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      gateway,
      clientId: CLIENT_ID,
      playlistId: PLAYLIST_ID,
    });
    const ack = createAckMock();

    await handler(
      {
        expectedSnapshotId: 'snapshot-1',
        expectedTrackUris: ['spotify:episode:example'],
        trackUris: ['spotify:track:0000000000000000000001'],
      },
      ack.ack,
    );

    expect(gateway.commitPlaylist).toHaveBeenCalledWith(
      PLAYLIST_ID,
      'snapshot-1',
      ['spotify:episode:example'],
      ['spotify:track:0000000000000000000001'],
    );
    expect(ackData(ack.spy)).toEqual({ snapshotId: 'snapshot-2' });
  });

  it('trackUris がトラック URI 形式でなければ VALIDATION を返す', async () => {
    const gateway = buildGateway();
    const handler = createSpotifyCommitPlaylistHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      gateway,
      clientId: CLIENT_ID,
      playlistId: PLAYLIST_ID,
    });

    const cases = [
      {
        expectedSnapshotId: 'snapshot-1',
        expectedTrackUris: [],
        trackUris: ['spotify:playlist:x'],
      },
      {
        expectedSnapshotId: 'snapshot-1',
        expectedTrackUris: [],
        trackUris: [123],
      },
      { expectedSnapshotId: '', expectedTrackUris: [], trackUris: [] },
      { expectedTrackUris: [], trackUris: [] },
      { expectedSnapshotId: 'snapshot-1', trackUris: [] },
      {
        expectedSnapshotId: 'snapshot-1',
        expectedTrackUris: [''],
        trackUris: [],
      },
      {
        expectedSnapshotId: 'snapshot-1',
        expectedTrackUris: [123],
        trackUris: [],
      },
    ];

    const codes = await Promise.all(
      cases.map(async (payload) => {
        const ack = createAckMock();
        await handler(payload, ack.ack);
        return ackErrorCode(ack.spy);
      }),
    );

    expect(codes).toEqual([
      'VALIDATION',
      'VALIDATION',
      'VALIDATION',
      'VALIDATION',
      'VALIDATION',
      'VALIDATION',
      'VALIDATION',
    ]);
    expect(gateway.commitPlaylist).not.toHaveBeenCalled();
  });

  it('gateway の CONFLICT は ack へ透過する(details も保つ)', async () => {
    const conflict = appErrorWithDetails('CONFLICT', '競合', { snapshotId: 'latest', trackUris: ['spotify:track:new'] });
    const handler = createSpotifyCommitPlaylistHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      gateway: buildGateway({
        commitPlaylist: vi.fn(() => Promise.resolve(err(conflict))),
      }),
      clientId: CLIENT_ID,
      playlistId: PLAYLIST_ID,
    });
    const ack = createAckMock();

    await handler(
      {
        expectedSnapshotId: 'snapshot-1',
        expectedTrackUris: [],
        trackUris: [],
      },
      ack.ack,
    );

    expect(lastAckResponse(ack.spy)).toEqual(err(conflict));
  });
});

const createSpotifyBeginAuthHandler = (
  deps: Omit<SpotifyHandlerDeps, 'gateway'> & { readonly gateway: SpotifyWebApiGateway },
): ReturnType<typeof bindSpotifyBeginAuthHandler> => bindSpotifyBeginAuthHandler({
  errorReporter: deps.errorReporter, clientId: deps.clientId,
  beginSpotifyAuthorizationUseCase: new BeginSpotifyAuthorizationUseCase(deps.gateway),
});
