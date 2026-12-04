import type { Mock } from 'vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CompleteSpotifyAuthorizationUseCase } from '@/application/complete-spotify-authorization-use-case';
import type { SpotifyLinkDTO } from '@/application/spotify-link-read-contract';
import type { SpotifyCallbackHandler } from '@/bundle/extension/spotify-callback';
import { createSpotifyCallbackHandler } from '@/bundle/extension/spotify-callback';
import type { SpotifyLinkProjector } from '@/bundle/extension/spotify-link-projector';
import { createSpotifyLinkProjector } from '@/bundle/extension/spotify-link-projector';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, isOk, ok } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';
import type {
  SpotifyTokenSnapshot, SpotifyTokenStore,
} from '@/infrastructure/spotify/spotify-token-store';
import type {
  createSpotifyWebApiGateway as createSpotifyWebApiGatewayContract,
} from '@/infrastructure/spotify/spotify-web-api-gateway';
import type { SpotifyHttpFetch } from '@/test/helpers/spotify-gateway-mocks';
import { createSpotifyWebApiGateway } from '@/test/helpers/spotify-gateway-mocks';

type SpotifyWebApiGateway =
  ReturnType<typeof createSpotifyWebApiGatewayContract>;

type SpotifyHttpResponseLike =
  Awaited<ReturnType<SpotifyHttpFetch>>;

afterEach(() => { vi.useRealTimers(); });

const CLIENT_ID = 'fake-client-id';
const ACCESS_TOKEN = 'fake-access-token';
const REFRESH_TOKEN = 'fake-refresh-token';
const NOW_MS = Date.parse('2026-07-25T12:00:00.000Z');
const AUTHORIZED: SpotifyTokenSnapshot = {
  accessToken: ACCESS_TOKEN,
  accessTokenExpiresAt: new Date(NOW_MS + 3600 * 1000).toISOString(),
  refreshToken: REFRESH_TOKEN,
  authorizedAt: '2026-07-25T11:00:00.000Z',
};
const NEAR_EXPIRY: SpotifyTokenSnapshot = {
  ...AUTHORIZED,
  accessTokenExpiresAt: new Date(NOW_MS + 60 * 1000).toISOString(),
};

const response = (status: number, body: unknown): SpotifyHttpResponseLike => ({
  ok: status >= 200 && status < 300,
  status,
  json: () => Promise.resolve(body),
  headers: { get: (): null => null },
});

const buildTokenStore = (
  initial: SpotifyTokenSnapshot | undefined,
): SpotifyTokenStore & { readonly peek: () => SpotifyTokenSnapshot | undefined } => {
  const ref: MutableRef<SpotifyTokenSnapshot | undefined> = { current: initial };
  return {
    load: () => Promise.resolve(ref.current),
    save: (snapshot): Promise<Result<void, AppError>> => {
      // eslint-disable-next-line functional/immutable-data -- テスト用ストアも保存結果を次回の読込みに反映する
      ref.current = snapshot;
      return Promise.resolve(ok(undefined));
    },
    clear: (): Promise<Result<void, AppError>> => {
      // eslint-disable-next-line functional/immutable-data -- テスト用ストアも削除結果を次回の読込みに反映する
      ref.current = undefined;
      return Promise.resolve(ok(undefined));
    },
    peek: (): SpotifyTokenSnapshot | undefined => ref.current,
  };
};

const buildAuthorizationFixture = (
  httpFetch: SpotifyHttpFetch,
  initial: SpotifyTokenSnapshot | undefined,
): {
  readonly gateway: SpotifyWebApiGateway;
  readonly callback: SpotifyCallbackHandler;
  readonly projector: SpotifyLinkProjector;
  readonly replicant: ReplicantValueStore<SpotifyLinkDTO>;
  readonly write: Mock<(value: SpotifyLinkDTO | undefined) => void>;
  readonly pending: Mock<(pending: boolean) => void>;
  readonly store: SpotifyTokenStore & { readonly peek: () => SpotifyTokenSnapshot | undefined };
} => {
  const write = vi.fn<(value: SpotifyLinkDTO | undefined) => void>();
  const replicant: ReplicantValueStore<SpotifyLinkDTO> = {
    get value(): SpotifyLinkDTO | undefined {
      const value = write.mock.lastCall?.[0];
      return value === undefined ? undefined : new Proxy(value, {});
    },
    set value(next: SpotifyLinkDTO | undefined) { write(next); },
  };
  const projector = createSpotifyLinkProjector({
    errorReporter: NOOP_ERROR_REPORTER, spotifyLinkReplicant: replicant,
  });
  const pending = vi.fn(projector.setPendingAuth);
  const store = buildTokenStore(initial);
  const gateway = createSpotifyWebApiGateway({
    errorReporter: NOOP_ERROR_REPORTER, clientId: CLIENT_ID, tokenStore: store, httpFetch,
    notifier: {
      onPendingAuthorizationChange: pending,
      onAuthorized: projector.markAuthorized,
      onPermanentFailure: projector.markPermanentFailure,
    },
  });
  const callback = createSpotifyCallbackHandler({
    errorReporter: NOOP_ERROR_REPORTER, logger: { warn: vi.fn() },
    completeSpotifyAuthorizationUseCase: new CompleteSpotifyAuthorizationUseCase({
      session: gateway, markAuthorizationFailed: projector.markAuthorizationFailed, warn: vi.fn(),
    }),
  });
  return { gateway, callback, projector, replicant, write, pending, store };
};

describe('Spotify 認可の寿命と表示', () => {
  it.each([
    { outcome: '成功', status: 200, body: {
      access_token: ACCESS_TOKEN, expires_in: 3600, refresh_token: REFRESH_TOKEN,
    } },
    { outcome: '失敗', status: 400, body: { error: 'invalid_grant' } },
  ])('トークン交換の $outcome 応答を待つ間は承認待ちを表示し完了後に解除する', async ({ status, body }) => {
    vi.useFakeTimers();
    const held = Promise.withResolvers<SpotifyHttpResponseLike>();
    const httpFetch = vi.fn<SpotifyHttpFetch>(() => held.promise);
    const fixture = buildAuthorizationFixture(httpFetch, undefined);
    using gateway = fixture.gateway;
    const beginning = gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');
    expect(fixture.replicant.value?.pendingAuth).toBe(true);
    const started = await beginning;
    if (!isOk(started)) throw new Error('テスト前提崩れ');

    const sent = Promise.withResolvers<undefined>();
    const statusCode = vi.fn();
    fixture.callback({ query: { code: 'fake-code', state: started.data.state } }, {
      status: statusCode, type: vi.fn(), send: (): void => { sent.resolve(undefined); },
    });

    expect(httpFetch).toHaveBeenCalledTimes(1);
    expect(fixture.replicant.value?.pendingAuth).toBe(true);
    expect(fixture.pending.mock.calls).toEqual([[true]]);
    expect(gateway.pendingAuthorizationState()).toBeUndefined();
    expect(isErr(await gateway.completeAuthorization('fake-code', started.data.state))).toBe(true);
    expect(httpFetch).toHaveBeenCalledTimes(1);
    held.resolve(response(status, body));
    await sent.promise;
    expect(statusCode.mock.calls).toEqual([[status === 200 ? 200 : 400]]);
    expect(fixture.replicant.value?.lastError === '').toBe(status === 200);
    expect(fixture.replicant.value?.pendingAuth).toBe(false);
    expect(fixture.replicant.value?.connected).toBe(status === 200);
    expect(fixture.pending.mock.calls).toEqual([[true], [false]]);
    expect(vi.getTimerCount()).toBe(0);
    expect(fixture.write.mock.calls.map(([value]) => [value?.connected, value?.pendingAuth])).toEqual(
      status === 200
        ? [[false, true], [true, true], [true, false]]
        : [[false, true], [false, false], [false, false]],
    );
  });

  it.each([200, 400])('古い交換の応答が %i でも新しい承認待ちと期限を解除しない', async (status) => {
    vi.useFakeTimers();
    const held = Promise.withResolvers<SpotifyHttpResponseLike>();
    const fixture = buildAuthorizationFixture(() => held.promise, undefined);
    using gateway = fixture.gateway;
    const first = await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');
    if (!isOk(first)) throw new Error('テスト前提崩れ');
    const sent = Promise.withResolvers<undefined>();
    fixture.callback({ query: { code: 'fake-code', state: first.data.state } }, {
      status: vi.fn(), type: vi.fn(), send: (): void => { sent.resolve(undefined); },
    });
    await vi.advanceTimersByTimeAsync(150_000);

    const newer = await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');
    if (!isOk(newer)) throw new Error('テスト前提崩れ');
    held.resolve(response(status, {
      access_token: ACCESS_TOKEN, expires_in: 3600, refresh_token: REFRESH_TOKEN,
    }));
    await sent.promise;

    expect(gateway.pendingAuthorizationState()).toBe(newer.data.state);
    expect(fixture.replicant.value?.pendingAuth).toBe(true);
    expect(fixture.pending.mock.calls).toEqual([[true], [true]]);
    await vi.advanceTimersByTimeAsync(150_000);
    expect(fixture.replicant.value?.pendingAuth).toBe(true);
    await vi.advanceTimersByTimeAsync(150_000);
    expect(gateway.pendingAuthorizationState()).toBeUndefined();
    expect(fixture.replicant.value?.pendingAuth).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('交換中でも認可開始から五分で承認待ちを解除し遅い応答で再解除しない', async () => {
    vi.useFakeTimers();
    const held = Promise.withResolvers<SpotifyHttpResponseLike>();
    const fixture = buildAuthorizationFixture(() => held.promise, undefined);
    using gateway = fixture.gateway;
    const started = await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');
    if (!isOk(started)) throw new Error('テスト前提崩れ');
    const completion = gateway.completeAuthorization('fake-code', started.data.state);
    expect(fixture.replicant.value?.pendingAuth).toBe(true);

    await vi.advanceTimersByTimeAsync(300_000);

    expect(fixture.replicant.value?.pendingAuth).toBe(false);
    expect(gateway.pendingAuthorizationState()).toBeUndefined();
    held.resolve(response(400, {}));
    await completion;
    expect(fixture.pending.mock.calls).toEqual([[true], [false]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    { reason: '拒否', query: { error: 'access_denied' } },
    { reason: 'code 欠落', query: {} },
  ])('$reason のコールバック後も同じ state を期限まで再利用でき待機表示だけ解除する', async ({ query }) => {
    vi.useFakeTimers();
    const httpFetch = vi.fn<SpotifyHttpFetch>(() => Promise.resolve(response(200, {
      access_token: ACCESS_TOKEN, expires_in: 3600, refresh_token: REFRESH_TOKEN,
    })));
    const fixture = buildAuthorizationFixture(httpFetch, undefined);
    using gateway = fixture.gateway;
    const started = await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');
    if (!isOk(started)) throw new Error('テスト前提崩れ');
    const status = vi.fn();
    const res = { status, type: vi.fn(), send: vi.fn() };

    fixture.callback({ query: { ...query, state: started.data.state } }, res);

    expect(status.mock.calls).toEqual([[400]]);
    expect(fixture.write.mock.calls.map(([value]) => [value?.pendingAuth, value?.lastError === ''])).toEqual([
      [true, true], [false, true], [false, false],
    ]);
    expect(fixture.replicant.value?.pendingAuth).toBe(false);
    expect(fixture.replicant.value?.lastError).toContain('再試行してください');
    expect(gateway.pendingAuthorizationState()).toBe(started.data.state);
    expect(httpFetch).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    expect(isOk(await gateway.completeAuthorization('fake-code', started.data.state))).toBe(true);
    expect(fixture.replicant.value?.connected).toBe(true);
    expect(fixture.replicant.value?.pendingAuth).toBe(false);
    expect(vi.getTimerCount()).toBe(0);

    const abandoned = await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');
    if (!isOk(abandoned)) throw new Error('テスト前提崩れ');
    fixture.callback({ query: { ...query, state: abandoned.data.state } }, res);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(gateway.pendingAuthorizationState()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    expect(isErr(await gateway.completeAuthorization('fake-code', abandoned.data.state))).toBe(true);
    expect(httpFetch).toHaveBeenCalledTimes(1);
  });

  it('旧トークンの恒久失効を検出しても新しい認可の承認待ちを維持する', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_MS);
    const fixture = buildAuthorizationFixture(() => Promise.resolve(response(400, { error: 'invalid_grant' })),
      NEAR_EXPIRY);
    using gateway = fixture.gateway;
    fixture.projector.restore(await gateway.restoreConnection());
    expect(fixture.replicant.value?.connected).toBe(true);
    const started = await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');
    if (!isOk(started)) throw new Error('テスト前提崩れ');

    const result = await gateway.searchTracks('架空曲');

    expect(isErr(result) && result.error.code).toBe('VALIDATION');
    expect(fixture.store.peek()).toBeUndefined();
    expect(fixture.replicant.value?.connected).toBe(false);
    expect(fixture.replicant.value?.pendingAuth).toBe(true);
    expect(fixture.replicant.value?.lastError).toContain('失効');
    expect(gateway.pendingAuthorizationState()).toBe(started.data.state);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(fixture.replicant.value?.pendingAuth).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('起動時の復元が遅れても開始済みの承認待ち表示を維持する', async () => {
    vi.useFakeTimers();
    const loaded = Promise.withResolvers<SpotifyTokenSnapshot | undefined>();
    const fixture = buildAuthorizationFixture(() => Promise.resolve(response(200, {})), undefined);
    using gateway = fixture.gateway;
    vi.spyOn(fixture.store, 'load').mockImplementation(() => loaded.promise);
    const restoration = gateway.restoreConnection();

    await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');
    loaded.resolve(AUTHORIZED);
    fixture.projector.restore(await restoration);

    expect(fixture.replicant.value).toMatchObject({ connected: true, pendingAuth: true });
    expect(vi.getTimerCount()).toBe(1);
  });

  it('交換中の破棄で待機とタイマーを解除し遅い成功応答でも待機解除を重ねない', async () => {
    vi.useFakeTimers();
    const held = Promise.withResolvers<SpotifyHttpResponseLike>();
    const fixture = buildAuthorizationFixture(() => held.promise, undefined);
    using gateway = fixture.gateway;
    const started = await gateway.beginAuthorization('http://127.0.0.1:9090/spotify/callback');
    if (!isOk(started)) throw new Error('テスト前提崩れ');
    const completion = gateway.completeAuthorization('fake-code', started.data.state);

    gateway[Symbol.dispose]();

    expect(fixture.replicant.value?.pendingAuth).toBe(false);
    expect(gateway.pendingAuthorizationState()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    held.resolve(response(200, {
      access_token: ACCESS_TOKEN, expires_in: 3600, refresh_token: REFRESH_TOKEN,
    }));
    expect(isOk(await completion)).toBe(true);
    expect(fixture.replicant.value).toMatchObject({ connected: true, pendingAuth: false });
    expect(fixture.pending.mock.calls).toEqual([[true], [false]]);
    expect(fixture.store.peek()?.accessToken).toBe(ACCESS_TOKEN);
  });
});
