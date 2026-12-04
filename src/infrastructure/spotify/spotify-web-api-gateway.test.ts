
import { createHash, randomBytes } from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, isOk, ok } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';
import type { SpotifyLinkNotifier } from '@/infrastructure/spotify/spotify-token-session';
import type {
  SpotifyTokenSnapshot,
  SpotifyTokenStore,
} from '@/infrastructure/spotify/spotify-token-store';
import {
  createUnconfiguredSpotifyWebApiGateway,
} from '@/infrastructure/spotify/spotify-web-api-gateway';
import { createSpotifyWebApiGateway } from '@/test/helpers/spotify-gateway-mocks';
import type { SpotifyHttpFetch } from '@/test/helpers/spotify-gateway-mocks';

type SpotifyHttpResponseLike =
  Awaited<ReturnType<SpotifyHttpFetch>>;

vi.mock('node:crypto', { spy: true });
afterEach(() => {
  vi.useRealTimers();
  vi.mocked(randomBytes).mockRestore();
});

// 架空値のみ(実在の client_id / playlist / トークンは書かない)。
const CLIENT_ID = 'fake-client-id';
const PLAYLIST_ID = '0000fakePlaylistId';
const ACCESS_TOKEN = 'fake-access-token';
const REFRESH_TOKEN = 'fake-refresh-token';
const NOW_MS = Date.parse('2026-07-25T12:00:00.000Z');

const AUTHORIZED: SpotifyTokenSnapshot = {
  accessToken: ACCESS_TOKEN,
  accessTokenExpiresAt: new Date(NOW_MS + 3600 * 1000).toISOString(),
  refreshToken: REFRESH_TOKEN,
  authorizedAt: '2026-07-25T11:00:00.000Z',
};

// 残り 1 分。更新余裕(5 分)を割っているため API 呼び出し前に refresh が走る。
const NEAR_EXPIRY: SpotifyTokenSnapshot = {
  ...AUTHORIZED,
  accessTokenExpiresAt: new Date(NOW_MS + 60 * 1000).toISOString(),
};

// ── fixture ────────────────────────────────────────────

type RecordedRequest = {
  readonly url: string;
  readonly method: string;
  readonly body: string | undefined;
  readonly authorization: string | undefined;
};

const response = (
  status: number,
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
): SpotifyHttpResponseLike => ({
  ok: status >= 200 && status < 300,
  status,
  json: () => Promise.resolve(body),
  headers: {
    get: (name: string): string | null => headers[name.toLowerCase()] ?? null,
  },
});

// 応答を投入順に返す fetch。要求内容(URL/method/body)を記録する。
const buildQueueFetch = (
  queue: readonly SpotifyHttpResponseLike[],
): {
  readonly httpFetch: SpotifyHttpFetch;
  readonly requests: () => readonly RecordedRequest[];
} => {
  const indexRef: MutableRef<number> = { current: 0 };
  const requestsRef: MutableRef<readonly RecordedRequest[]> = { current: [] };
  const httpFetch: SpotifyHttpFetch = (url, init) => {
    // eslint-disable-next-line functional/immutable-data -- test fixture: 要求の観察ログ累積
    requestsRef.current = [
      ...requestsRef.current,
      {
        url,
        method: init?.method ?? 'GET',
        body: init?.body,
        authorization: init?.headers?.['authorization'],
      },
    ];
    const next = queue[indexRef.current];
    // eslint-disable-next-line functional/immutable-data -- test fixture: 応答キューの読み進め
    indexRef.current = indexRef.current + 1;
    if (next === undefined) {
      return Promise.reject(new Error(`応答キューが尽きました: ${url}`));
    }
    return Promise.resolve(next);
  };
  return {
    httpFetch,
    requests: (): readonly RecordedRequest[] => requestsRef.current,
  };
};

// in-memory token store。save/clear の結果を load から観測できる。
const buildTokenStore = (
  initial: SpotifyTokenSnapshot | undefined,
): SpotifyTokenStore & { readonly peek: () => SpotifyTokenSnapshot | undefined } => {
  const ref: MutableRef<SpotifyTokenSnapshot | undefined> = { current: initial };
  return {
    load: () => Promise.resolve(ref.current),
    save: (snapshot): Promise<Result<void, AppError>> => {
      // eslint-disable-next-line functional/immutable-data -- test fixture: in-memory 永続の更新
      ref.current = snapshot;
      return Promise.resolve(ok(undefined));
    },
    clear: (): Promise<Result<void, AppError>> => {
      // eslint-disable-next-line functional/immutable-data -- test fixture: in-memory 永続の削除
      ref.current = undefined;
      return Promise.resolve(ok(undefined));
    },
    peek: (): SpotifyTokenSnapshot | undefined => ref.current,
  };
};

const buildNotifier = (): SpotifyLinkNotifier & {
  readonly authorizedSpy: ReturnType<typeof vi.fn>;
  readonly permanentSpy: ReturnType<typeof vi.fn>;
} => {
  const authorizedSpy = vi.fn();
  const permanentSpy = vi.fn();
  return {
    onPendingAuthorizationChange: vi.fn(),
    onAuthorized: authorizedSpy,
    onPermanentFailure: permanentSpy,
    authorizedSpy,
    permanentSpy,
  };
};

// CONFLICT の details(unknown)を読むための検証スキーマ。
const conflictDetailsSchema = z.object({
  latest: z.object({
    snapshotId: z.string(),
    items: z.array(z.object({ trackUri: z.string() })),
  }),
});

const playlistHead = (snapshotId: string): SpotifyHttpResponseLike =>
  response(200, { name: '架空プレイリスト', snapshot_id: snapshotId });

const itemsPage = (
  uris: readonly string[],
  total: number,
): SpotifyHttpResponseLike =>
  response(200, {
    total,
    items: uris.map((uri) => ({
      item: {
        uri,
        name: `曲 ${uri}`,
        artists: [{ name: '架空アーティスト' }],
        album: { name: '架空アルバム' },
      },
    })),
  });

const trackUris = (count: number, offset = 0): readonly string[] =>
  Array.from(
    { length: count },
    (_unused, index) =>
      `spotify:track:${String(offset + index).padStart(22, '0')}`,
  );

// ── テスト ─────────────────────────────────────────────

describe('createUnconfiguredSpotifyWebApiGateway', () => {
  it('全メソッドが VALIDATION を返す(client_id 未設定)', async () => {
    const gateway = createUnconfiguredSpotifyWebApiGateway();

    const results = [
      await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback'),
      await gateway.completeAuthorization('code', 'state'),
      await gateway.fetchPlaylist(PLAYLIST_ID),
      await gateway.searchTracks('検索語'),
      await gateway.commitPlaylist(PLAYLIST_ID, 'snapshot', [], []),
    ];

    // 戻り型が異なる Result を 1 配列で扱うため、判別は success プロパティで直接行う。
    expect(results.every((result) => !result.success)).toBe(true);
    expect(
      results.map((result) => (result.success ? 'ok' : result.error.code)),
    ).toEqual([
      'VALIDATION',
      'VALIDATION',
      'VALIDATION',
      'VALIDATION',
      'VALIDATION',
    ]);
    expect(gateway.pendingAuthorizationState()).toBeUndefined();
  });
});

describe('認可(PKCE)', () => {
  it('再認可の乱数生成が失敗しても既存の state と期限タイマーを維持する', async () => {
    vi.useFakeTimers();
    const pending = vi.fn();
    const generateRandom = vi.mocked(randomBytes).mockImplementation((size) => Buffer.alloc(size, 1));
    using gateway = createSpotifyWebApiGateway({
      errorReporter: NOOP_ERROR_REPORTER, clientId: CLIENT_ID,
      tokenStore: buildTokenStore(undefined),
      notifier: { onPendingAuthorizationChange: pending, onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
    });
    const first = await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');
    if (!isOk(first)) throw new Error('テスト前提崩れ');
    generateRandom.mockImplementationOnce(() => { throw new Error('乱数生成失敗'); });

    expect(() => gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback')).toThrow('乱数生成失敗');

    expect(gateway.pendingAuthorizationState()).toBe(first.data.state);
    expect(vi.getTimerCount()).toBe(1);
    expect(pending.mock.calls).toEqual([[true]]);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(gateway.pendingAuthorizationState()).toBeUndefined();
    expect(pending.mock.calls).toEqual([[true], [false]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('認可開始から五分経過した state はトークン交換できない', async () => {
    const now = vi.fn(() => NOW_MS);
    const fake = buildQueueFetch([response(200, {
      access_token: ACCESS_TOKEN, expires_in: 3600, refresh_token: REFRESH_TOKEN,
    })]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER, clientId: CLIENT_ID,
      tokenStore: buildTokenStore(undefined), httpFetch: fake.httpFetch, nowMs: now,
    });
    const started = await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');
    if (!isOk(started)) throw new Error('テスト前提崩れ');
    now.mockReturnValue(NOW_MS + 5 * 60 * 1000);

    const completed = await gateway.completeAuthorization('fake-code', started.data.state);

    expect(isErr(completed) && completed.error.code).toBe('VALIDATION');
    expect(gateway.pendingAuthorizationState()).toBeUndefined();
    expect(fake.requests()).toEqual([]);
  });

  it('認可を再開すると古い期限で待機表示を消さず最新の期限で破棄する', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
    const pending = vi.fn();
    using gateway = createSpotifyWebApiGateway({
      errorReporter: NOOP_ERROR_REPORTER, clientId: CLIENT_ID,
      tokenStore: buildTokenStore(undefined),
      notifier: { onPendingAuthorizationChange: pending, onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
    });
    const first = await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');
    if (!isOk(first)) throw new Error('テスト前提崩れ');
    await vi.advanceTimersByTimeAsync(150_000);
    const second = await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');
    if (!isOk(second)) throw new Error('テスト前提崩れ');

    await vi.advanceTimersByTimeAsync(150_000);
    expect(gateway.pendingAuthorizationState()).toBe(second.data.state);
    expect(pending.mock.calls).toEqual([[true], [true]]);
    const old = await gateway.completeAuthorization('fake-code', first.data.state);
    expect(isErr(old) && old.error.code).toBe('VALIDATION');
    await vi.advanceTimersByTimeAsync(150_000);

    expect(gateway.pendingAuthorizationState()).toBeUndefined();
    expect(pending.mock.calls).toEqual([[true], [true], [false]]);
  });

  it('gateway の破棄は試行と期限タイマーを両方破棄する', async () => {
    vi.useFakeTimers();
    const pending = vi.fn();
    const fake = buildQueueFetch([]);
    using gateway = createSpotifyWebApiGateway({
      errorReporter: NOOP_ERROR_REPORTER, clientId: CLIENT_ID,
      tokenStore: buildTokenStore(undefined), httpFetch: fake.httpFetch,
      notifier: { onPendingAuthorizationChange: pending, onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
    });
    const started = await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');
    if (!isOk(started)) throw new Error('テスト前提崩れ');

    gateway[Symbol.dispose]();

    const completed = await gateway.completeAuthorization('fake-code', started.data.state);
    expect(isErr(completed) && completed.error.code).toBe('VALIDATION');
    expect(fake.requests()).toEqual([]);
    expect(gateway.pendingAuthorizationState()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    expect(pending.mock.calls).toEqual([[true], [false]]);
  });

  it('復元と操作が並行しても保存トークンを一度だけ読み表示用の接続情報を返す', async () => {
    const store = buildTokenStore(AUTHORIZED);
    const restored = Promise.withResolvers<SpotifyTokenSnapshot | undefined>();
    const load = vi.spyOn(store, 'load').mockImplementation(() => restored.promise);
    const fake = buildQueueFetch([response(200, { tracks: { items: [] } })]);
    using gateway = createSpotifyWebApiGateway({
      errorReporter: NOOP_ERROR_REPORTER, clientId: CLIENT_ID,
      tokenStore: store, httpFetch: fake.httpFetch, nowMs: () => NOW_MS,
      notifier: buildNotifier(),
    });

    const status = gateway.restoreConnection();
    const search = gateway.searchTracks('架空曲');
    restored.resolve(AUTHORIZED);

    expect(await status).toEqual({
      connected: true, authorizedAt: AUTHORIZED.authorizedAt, expiresAt: '2027-01-25T11:00:00.000Z',
    });
    await search;
    await gateway.restoreConnection();
    expect(load).toHaveBeenCalledTimes(1);
    expect(fake.requests()[0]?.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
  });

  it('起動時の復元後は初回操作でも保存先の外部変更を再読込みしない', async () => {
    const store = buildTokenStore(AUTHORIZED);
    const load = vi.spyOn(store, 'load');
    const fake = buildQueueFetch([response(200, { tracks: { items: [] } })]);
    using gateway = createSpotifyWebApiGateway({
      errorReporter: NOOP_ERROR_REPORTER, clientId: CLIENT_ID,
      tokenStore: store, httpFetch: fake.httpFetch, nowMs: () => NOW_MS,
      notifier: buildNotifier(),
    });
    await gateway.restoreConnection();

    await store.save({ ...AUTHORIZED, accessToken: 'fake-replaced-access-token' });
    const result = await gateway.searchTracks('架空曲');

    expect(isOk(result)).toBe(true);
    expect(store.peek()?.accessToken).toBe('fake-replaced-access-token');
    expect(load).toHaveBeenCalledTimes(1);
    expect(fake.requests()[0]?.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
  });

  it('復元の読込が認可完了より遅れても新しいトークンを失わない', async () => {
    const restored = Promise.withResolvers<SpotifyTokenSnapshot | undefined>();
    const store = {
      ...buildTokenStore(undefined), load: (): Promise<SpotifyTokenSnapshot | undefined> => restored.promise,
    };
    const fake = buildQueueFetch([
      response(200, { access_token: ACCESS_TOKEN, expires_in: 3600, refresh_token: REFRESH_TOKEN }),
      response(200, { tracks: { items: [] } }),
    ]);
    using gateway = createSpotifyWebApiGateway({
      errorReporter: NOOP_ERROR_REPORTER, clientId: CLIENT_ID,
      tokenStore: store, httpFetch: fake.httpFetch, nowMs: () => NOW_MS,
      notifier: buildNotifier(),
    });
    const status = gateway.restoreConnection();
    const started = await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');
    if (!isOk(started)) throw new Error('テスト前提崩れ');
    await gateway.completeAuthorization('fake-code', started.data.state);

    restored.resolve(undefined);

    expect(await status).toEqual({
      connected: true, authorizedAt: '2026-07-25T12:00:00.000Z', expiresAt: '2027-01-25T12:00:00.000Z',
    });
    expect(isOk(await gateway.searchTracks('架空曲'))).toBe(true);
    expect(fake.requests()[1]?.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
  });

  it('beginAuthorization は S256 の認可 URL を返し進行中 state を保持する', async () => {
    const fake = buildQueueFetch([]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(undefined),
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const started = await gateway.beginAuthorization(
      'http://127.0.0.1:9090/spotify/callback',
    );

    expect(isOk(started)).toBe(true);
    if (!isOk(started)) return;
    const url = new URL(started.data.authorizeUrl);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe(started.data.state);
    expect(gateway.pendingAuthorizationState()).toBe(started.data.state);
  });

  it('completeAuthorization は保持していた verifier を code_verifier として送る(challenge と対応する)', async () => {
    const fake = buildQueueFetch([
      response(200, {
        access_token: ACCESS_TOKEN,
        expires_in: 3600,
        refresh_token: REFRESH_TOKEN,
      }),
    ]);
    const store = buildTokenStore(undefined);
    const notifier = buildNotifier();
    using gateway = createSpotifyWebApiGateway({
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: store,
      notifier,
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const started = await gateway.beginAuthorization(
      'http://127.0.0.1:9090/spotify/callback',
    );
    if (!isOk(started)) throw new Error('認可開始に失敗');
    const challenge = new URL(started.data.authorizeUrl).searchParams.get(
      'code_challenge',
    );

    const completed = await gateway.completeAuthorization(
      'fake-code',
      started.data.state,
    );

    expect(isOk(completed)).toBe(true);
    const request = fake.requests()[0];
    expect(request?.url).toBe('https://accounts.spotify.com/api/token');
    expect(request?.method).toBe('POST');
    const form = new URLSearchParams(request?.body ?? '');
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('client_id')).toBe(CLIENT_ID);
    const verifier = form.get('code_verifier') ?? '';
    expect(
      createHash('sha256')
        .update(verifier)
        .digest('base64')
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replaceAll('=', ''),
    ).toBe(challenge);
    // トークンは永続され、認可完了が通知される。
    expect(store.peek()?.refreshToken).toBe(REFRESH_TOKEN);
    expect(store.peek()?.authorizedAt).toBe(new Date(NOW_MS).toISOString());
    expect(notifier.authorizedSpy).toHaveBeenCalledWith(
      new Date(NOW_MS).toISOString(),
    );
    // 認可コードは使い捨てのため進行中認可は解除される。
    expect(gateway.pendingAuthorizationState()).toBeUndefined();
  });

  it('トークン交換の redirect_uri は beginAuthorization で構成した値をそのまま使う', async () => {
    const fake = buildQueueFetch([
      response(200, {
        access_token: ACCESS_TOKEN,
        expires_in: 3600,
        refresh_token: REFRESH_TOKEN,
      }),
    ]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(undefined),
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const started = await gateway.beginAuthorization(
      'https://layouts.example.test/spotify/callback',
    );
    if (!isOk(started)) throw new Error('認可開始に失敗');
    await gateway.completeAuthorization('fake-code', started.data.state);

    const form = new URLSearchParams(fake.requests()[0]?.body ?? '');
    // authorize と token で redirect_uri が完全一致することが Spotify の要件。
    expect(form.get('redirect_uri')).toBe(
      'https://layouts.example.test/spotify/callback',
    );
    expect(
      new URL(started.data.authorizeUrl).searchParams.get('redirect_uri'),
    ).toBe('https://layouts.example.test/spotify/callback');
  });

  it('state が一致しなければ VALIDATION を返し token エンドポイントを叩かない', async () => {
    const fake = buildQueueFetch([]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(undefined),
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });
    await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');

    const completed = await gateway.completeAuthorization(
      'fake-code',
      'someone-elses-state',
    );

    expect(isErr(completed)).toBe(true);
    if (!isErr(completed)) return;
    expect(completed.error.code).toBe('VALIDATION');
    expect(fake.requests()).toEqual([]);
  });

  it('認可開始を 2 回行うと最新の state だけが有効になる', async () => {
    const fake = buildQueueFetch([]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(undefined),
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const first = await gateway.beginAuthorization(
      'http://127.0.0.1:9090/spotify/callback',
    );
    const second = await gateway.beginAuthorization(
      'http://127.0.0.1:9090/spotify/callback',
    );
    if (!isOk(first) || !isOk(second)) throw new Error('認可開始に失敗');

    expect(gateway.pendingAuthorizationState()).toBe(second.data.state);
    const completed = await gateway.completeAuthorization(
      'fake-code',
      first.data.state,
    );
    expect(isErr(completed)).toBe(true);
  });
});

describe('トークン更新', () => {
  it('残り 5 分未満なら API 呼び出し前に refresh し、新しいアクセストークンで要求する', async () => {
    const fake = buildQueueFetch([
      response(200, { access_token: 'fake-access-token-2', expires_in: 3600 }),
      response(200, { tracks: { items: [] } }),
    ]);
    const store = buildTokenStore(NEAR_EXPIRY);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: store,
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const result = await gateway.searchTracks('検索語');

    expect(isOk(result)).toBe(true);
    expect(fake.requests()[0]?.url).toBe('https://accounts.spotify.com/api/token');
    expect(fake.requests()[1]?.authorization).toBe('Bearer fake-access-token-2');
    // refresh 応答に refresh_token が無い場合は既存を維持する。
    expect(store.peek()?.refreshToken).toBe(REFRESH_TOKEN);
    expect(store.peek()?.accessToken).toBe('fake-access-token-2');
  });

  it('refresh 応答に新しい refresh_token があれば差し替える', async () => {
    const fake = buildQueueFetch([
      response(200, {
        access_token: 'fake-access-token-2',
        expires_in: 3600,
        refresh_token: 'fake-refresh-token-2',
      }),
      response(200, { tracks: { items: [] } }),
    ]);
    const store = buildTokenStore(NEAR_EXPIRY);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: store,
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    await gateway.searchTracks('検索語');

    expect(store.peek()?.refreshToken).toBe('fake-refresh-token-2');
  });

  it('並行して 2 つの API 呼び出しが来ても token エンドポイントへの POST は 1 回だけ(single-flight)', async () => {
    const tokenCallsRef: MutableRef<number> = { current: 0 };
    const httpFetch: SpotifyHttpFetch = (url) => {
      if (url === 'https://accounts.spotify.com/api/token') {
        // eslint-disable-next-line functional/immutable-data -- test fixture: token 要求回数の計上
        tokenCallsRef.current = tokenCallsRef.current + 1;
        return Promise.resolve(
          response(200, {
            access_token: 'fake-access-token-2',
            expires_in: 3600,
            refresh_token: 'fake-refresh-token-2',
          }),
        );
      }
      return Promise.resolve(response(200, { tracks: { items: [] } }));
    };
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(NEAR_EXPIRY),
      httpFetch,
      nowMs: () => NOW_MS,
    });

    const [first, second] = await Promise.all([
      gateway.searchTracks('検索語 1'),
      gateway.searchTracks('検索語 2'),
    ]);

    expect(isOk(first)).toBe(true);
    expect(isOk(second)).toBe(true);
    expect(tokenCallsRef.current).toBe(1);
  });

  it('invalid_grant は恒久失敗として通知しトークンを破棄する', async () => {
    const fake = buildQueueFetch([
      response(400, { error: 'invalid_grant', error_description: 'revoked' }),
    ]);
    const store = buildTokenStore(NEAR_EXPIRY);
    const notifier = buildNotifier();
    using gateway = createSpotifyWebApiGateway({
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: store,
      notifier,
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const result = await gateway.searchTracks('検索語');

    expect(isErr(result)).toBe(true);
    expect(notifier.permanentSpy).toHaveBeenCalledTimes(1);
    expect(store.peek()).toBeUndefined();
  });

  it('5xx / 通信断は EXTERNAL を返し接続状態(トークン)を維持する', async () => {
    const serverError = buildQueueFetch([response(500, {})]);
    const storeA = buildTokenStore(NEAR_EXPIRY);
    const notifierA = buildNotifier();
    using gatewayA = createSpotifyWebApiGateway({
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: storeA,
      notifier: notifierA,
      httpFetch: serverError.httpFetch,
      nowMs: () => NOW_MS,
    });

    const onServerError = await gatewayA.searchTracks('検索語');

    expect(isErr(onServerError)).toBe(true);
    if (!isErr(onServerError)) return;
    expect(onServerError.error.code).toBe('EXTERNAL');
    expect(notifierA.permanentSpy).not.toHaveBeenCalled();
    expect(storeA.peek()).toEqual(NEAR_EXPIRY);

    const storeB = buildTokenStore(NEAR_EXPIRY);
    const notifierB = buildNotifier();
    using gatewayB = createSpotifyWebApiGateway({
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: storeB,
      notifier: notifierB,
      httpFetch: () => Promise.reject(new Error('ECONNREFUSED')),
      nowMs: () => NOW_MS,
    });

    const onNetworkError = await gatewayB.searchTracks('検索語');

    expect(isErr(onNetworkError)).toBe(true);
    if (!isErr(onNetworkError)) return;
    expect(onNetworkError.error.code).toBe('EXTERNAL');
    expect(notifierB.permanentSpy).not.toHaveBeenCalled();
    expect(storeB.peek()).toEqual(NEAR_EXPIRY);
  });

  it('未認可(トークン不在)なら API を叩かず VALIDATION を返す', async () => {
    const fake = buildQueueFetch([]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(undefined),
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const result = await gateway.fetchPlaylist(PLAYLIST_ID);

    expect(isErr(result)).toBe(true);
    if (!isErr(result)) return;
    expect(result.error.code).toBe('VALIDATION');
    expect(fake.requests()).toEqual([]);
  });
});

describe('429 応答', () => {
  it('Retry-After 秒だけ待って 1 回だけ再送する', async () => {
    const fake = buildQueueFetch([
      response(429, {}, { 'retry-after': '2' }),
      response(200, { tracks: { items: [] } }),
    ]);
    const sleep = vi.fn(() => Promise.resolve());
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(AUTHORIZED),
      httpFetch: fake.httpFetch,
      sleep,
      nowMs: () => NOW_MS,
    });

    const result = await gateway.searchTracks('検索語');

    expect(isOk(result)).toBe(true);
    expect(sleep).toHaveBeenCalledWith(2000);
    expect(fake.requests()).toHaveLength(2);
  });

  it('再送後も 429 なら EXTERNAL を返す(無限に粘らない)', async () => {
    const fake = buildQueueFetch([
      response(429, {}, { 'retry-after': '1' }),
      response(429, {}, { 'retry-after': '1' }),
    ]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(AUTHORIZED),
      httpFetch: fake.httpFetch,
      sleep: () => Promise.resolve(),
      nowMs: () => NOW_MS,
    });

    const result = await gateway.searchTracks('検索語');

    expect(isErr(result)).toBe(true);
    if (!isErr(result)) return;
    expect(result.error.code).toBe('EXTERNAL');
    expect(fake.requests()).toHaveLength(2);
  });
});

describe('fetchPlaylist', () => {
  it('本体 GET → items ページング → 本体 GET 再照合の 3 段で一覧を確定する', async () => {
    const firstPage = trackUris(100);
    const secondPage = trackUris(20, 100);
    const fake = buildQueueFetch([
      playlistHead('snapshot-1'),
      itemsPage(firstPage, 120),
      itemsPage(secondPage, 120),
      playlistHead('snapshot-1'),
    ]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(AUTHORIZED),
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const result = await gateway.fetchPlaylist(PLAYLIST_ID);

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.data.name).toBe('架空プレイリスト');
    expect(result.data.snapshotId).toBe('snapshot-1');
    expect(result.data.totalCount).toBe(120);
    expect(result.data.items.map((item) => item.trackUri)).toEqual([
      ...firstPage,
      ...secondPage,
    ]);
    expect(result.data.items[0]).toEqual({
      trackUri: firstPage[0],
      trackName: `曲 ${firstPage[0] ?? ''}`,
      artistNames: ['架空アーティスト'],
      albumName: '架空アルバム',
    });
    // 非 Deprecated の items エンドポイントを offset 100 刻みで叩く。
    expect(fake.requests().map((request) => request.url)).toEqual([
      `https://api.spotify.com/v1/playlists/${PLAYLIST_ID}`,
      `https://api.spotify.com/v1/playlists/${PLAYLIST_ID}/items?limit=100&offset=0`,
      `https://api.spotify.com/v1/playlists/${PLAYLIST_ID}/items?limit=100&offset=100`,
      `https://api.spotify.com/v1/playlists/${PLAYLIST_ID}`,
    ]);
  });

  it('取得中に snapshot が変わったら 1 回だけやり直す', async () => {
    const fake = buildQueueFetch([
      playlistHead('snapshot-1'),
      itemsPage(trackUris(2), 2),
      playlistHead('snapshot-2'),
      playlistHead('snapshot-2'),
      itemsPage(trackUris(2), 2),
      playlistHead('snapshot-2'),
    ]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(AUTHORIZED),
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const result = await gateway.fetchPlaylist(PLAYLIST_ID);

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.data.snapshotId).toBe('snapshot-2');
    expect(fake.requests()).toHaveLength(6);
  });

  it('やり直しても snapshot が一致しなければ EXTERNAL を返す', async () => {
    const fake = buildQueueFetch([
      playlistHead('snapshot-1'),
      itemsPage(trackUris(2), 2),
      playlistHead('snapshot-2'),
      playlistHead('snapshot-3'),
      itemsPage(trackUris(2), 2),
      playlistHead('snapshot-4'),
    ]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(AUTHORIZED),
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const result = await gateway.fetchPlaylist(PLAYLIST_ID);

    expect(isErr(result)).toBe(true);
    if (!isErr(result)) return;
    expect(result.error.code).toBe('EXTERNAL');
  });

  it('item が null の項目(ローカルファイル等)は捨てても取得が終わる', async () => {
    const fake = buildQueueFetch([
      playlistHead('snapshot-1'),
      response(200, {
        total: 2,
        items: [
          { item: null },
          {
            item: {
              uri: 'spotify:track:0000000000000000000001',
              name: '曲',
              artists: [{ name: '架空アーティスト' }],
              album: { name: '架空アルバム' },
            },
          },
        ],
      }),
      playlistHead('snapshot-1'),
    ]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(AUTHORIZED),
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const result = await gateway.fetchPlaylist(PLAYLIST_ID);

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.data.totalCount).toBe(1);
  });
});

describe('searchTracks', () => {
  it('type=track・上位 10 件(新規登録クライアントの limit 上限)で検索し楽曲へ写像する', async () => {
    const fake = buildQueueFetch([
      response(200, {
        tracks: {
          items: [
            {
              uri: 'spotify:track:0000000000000000000001',
              name: '架空曲',
              artists: [{ name: '架空アーティスト 1' }, { name: '架空アーティスト 2' }],
              album: { name: '架空アルバム' },
            },
            null,
          ],
        },
      }),
    ]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(AUTHORIZED),
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const result = await gateway.searchTracks('架空 曲');

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.data).toEqual([
      {
        trackUri: 'spotify:track:0000000000000000000001',
        trackName: '架空曲',
        artistNames: ['架空アーティスト 1', '架空アーティスト 2'],
        albumName: '架空アルバム',
      },
    ]);
    expect(fake.requests()[0]?.url).toBe(
      'https://api.spotify.com/v1/search?q=%E6%9E%B6%E7%A9%BA%20%E6%9B%B2&type=track&limit=10',
    );
  });
});

describe('commitPlaylist', () => {
  it('snapshot 照合 → PUT で先頭 100 件を全置換 → 残りを POST で追補する(順序を保つ)', async () => {
    const uris = trackUris(230);
    const fake = buildQueueFetch([
      playlistHead('snapshot-1'),
      response(200, { snapshot_id: 'snapshot-2' }),
      response(200, { snapshot_id: 'snapshot-3' }),
      response(200, { snapshot_id: 'snapshot-4' }),
    ]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(AUTHORIZED),
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const result = await gateway.commitPlaylist(
      PLAYLIST_ID,
      'snapshot-1',
      [],
      uris,
    );

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;
    expect(result.data.snapshotId).toBe('snapshot-4');

    const requests = fake.requests();
    expect(requests.map((request) => request.method)).toEqual([
      'GET',
      'PUT',
      'POST',
      'POST',
    ]);
    expect(requests[1]?.body).toBe(
      JSON.stringify({ uris: uris.slice(0, 100) }),
    );
    expect(requests[2]?.body).toBe(
      JSON.stringify({ uris: uris.slice(100, 200) }),
    );
    expect(requests[3]?.body).toBe(JSON.stringify({ uris: uris.slice(200) }));
  });

  it('100 件以下なら PUT 1 回だけで済ませる', async () => {
    const fake = buildQueueFetch([
      playlistHead('snapshot-1'),
      response(200, { snapshot_id: 'snapshot-2' }),
    ]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(AUTHORIZED),
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const result = await gateway.commitPlaylist(
      PLAYLIST_ID,
      'snapshot-1',
      [],
      trackUris(100),
    );

    expect(isOk(result)).toBe(true);
    expect(fake.requests().map((request) => request.method)).toEqual([
      'GET',
      'PUT',
    ]);
  });

  it('snapshot が異なっても取得時の曲順と一致すれば保存する', async () => {
    const original = [trackUris(1)[0] ?? '', trackUris(1)[0] ?? ''];
    const fake = buildQueueFetch([
      playlistHead('snapshot-9'),
      playlistHead('snapshot-9'),
      itemsPage(original, 2),
      playlistHead('snapshot-9'),
      response(200, { snapshot_id: 'snapshot-10' }),
    ]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(AUTHORIZED),
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const result = await gateway.commitPlaylist(
      PLAYLIST_ID,
      'snapshot-1',
      original,
      trackUris(1),
    );

    expect(isOk(result)).toBe(true);
    expect(fake.requests().map((request) => request.method)).toEqual([
      'GET',
      'GET',
      'GET',
      'GET',
      'PUT',
    ]);
  });

  it('最新一覧を取得できなければ保存せずエラーを返す', async () => {
    const fake = buildQueueFetch([
      playlistHead('snapshot-9'),
      response(500, {}),
    ]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(AUTHORIZED),
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const result = await gateway.commitPlaylist(
      PLAYLIST_ID,
      'snapshot-1',
      [],
      trackUris(1),
    );

    expect(isErr(result) && result.error.code).toBe('EXTERNAL');
    expect(fake.requests().every((request) => request.method === 'GET')).toBe(
      true,
    );
  });

  it('snapshot も取得時の曲順も異なれば CONFLICT を返し details に最新一覧を同梱する', async () => {
    const latestUris = trackUris(3);
    const fake = buildQueueFetch([
      playlistHead('snapshot-9'),
      playlistHead('snapshot-9'),
      itemsPage(latestUris, 3),
      playlistHead('snapshot-9'),
    ]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(AUTHORIZED),
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const result = await gateway.commitPlaylist(
      PLAYLIST_ID,
      'snapshot-1',
      latestUris.toReversed(),
      trackUris(1),
    );

    expect(isErr(result)).toBe(true);
    if (!isErr(result)) return;
    expect(result.error.code).toBe('CONFLICT');
    // details は unknown で運ぶため、テスト側も zod で検証して読む(as を使わない)。
    const parsedDetails = conflictDetailsSchema.safeParse(result.error.details);
    expect(parsedDetails.success).toBe(true);
    if (!parsedDetails.success) return;
    expect(parsedDetails.data.latest.snapshotId).toBe('snapshot-9');
    expect(
      parsedDetails.data.latest.items.map((item) => item.trackUri),
    ).toEqual(latestUris);
    // 置換要求は一切出さない。
    expect(fake.requests().every((request) => request.method === 'GET')).toBe(
      true,
    );
  });

  it('置換途中の失敗は EXTERNAL を返す', async () => {
    const fake = buildQueueFetch([
      playlistHead('snapshot-1'),
      response(200, { snapshot_id: 'snapshot-2' }),
      response(500, {}),
    ]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(AUTHORIZED),
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const result = await gateway.commitPlaylist(
      PLAYLIST_ID,
      'snapshot-1',
      [],
      trackUris(150),
    );

    expect(isErr(result)).toBe(true);
    if (!isErr(result)) return;
    expect(result.error.code).toBe('EXTERNAL');
  });
});

describe('秘密値の非漏洩', () => {
  it('失敗時のエラーメッセージにアクセストークン / リフレッシュトークンを含めない', async () => {
    const fake = buildQueueFetch([response(500, {}), response(500, {})]);
    using gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
      errorReporter: NOOP_ERROR_REPORTER,
      clientId: CLIENT_ID,
      tokenStore: buildTokenStore(AUTHORIZED),
      httpFetch: fake.httpFetch,
      nowMs: () => NOW_MS,
    });

    const failures = [
      await gateway.fetchPlaylist(PLAYLIST_ID),
      await gateway.searchTracks('検索語'),
    ];

    failures.forEach((failure) => {
      if (failure.success) throw new Error('失敗が期待される');
      expect(failure.error.message).not.toContain(ACCESS_TOKEN);
      expect(failure.error.message).not.toContain(REFRESH_TOKEN);
      expect(JSON.stringify(failure.error.message)).not.toContain('Bearer');
    });
  });
});
