import { describe, expect, it, vi } from 'vitest';

import { CompleteSpotifyAuthorizationUseCase } from '@/application/complete-spotify-authorization-use-case';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import type { SpotifyCallbackHandler } from '@/bundle/extension/spotify-callback';
import { createSpotifyCallbackHandler as bindSpotifyCallbackHandler } from '@/bundle/extension/spotify-callback';
import type { SpotifyLinkProjector } from '@/bundle/extension/spotify-link-projector';
import { appError } from '@/domain/shared/app-error';
import { err, ok } from '@/domain/shared/result';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import type { SpotifyTokenStore } from '@/infrastructure/spotify/spotify-token-store';
import type {
  createSpotifyWebApiGateway as createSpotifyWebApiGatewayContract,
} from '@/infrastructure/spotify/spotify-web-api-gateway';
import type { SpotifyHttpFetch } from '@/test/helpers/spotify-gateway-mocks';
import { createSpotifyWebApiGateway } from '@/test/helpers/spotify-gateway-mocks';

type SpotifyWebApiGateway =
  ReturnType<typeof createSpotifyWebApiGatewayContract>;

type SpotifyCallbackRequestLike =
  Parameters<SpotifyCallbackHandler>[0];

type SpotifyCallbackResponseLike =
  Parameters<SpotifyCallbackHandler>[1];

const PENDING_STATE = 'fake-pending-state';

const buildGateway = (
  overrides: Partial<SpotifyWebApiGateway> = {},
): SpotifyWebApiGateway => ({
  [Symbol.dispose]: (): void => undefined,
  dismissAuthorization: (): void => undefined,
  restoreConnection: () => Promise.resolve({ connected: false, authorizedAt: '', expiresAt: '' }),
  beginAuthorization: vi.fn(() =>
    Promise.resolve(
      ok({
        authorizeUrl: 'https://accounts.spotify.com/authorize',
        state: PENDING_STATE,
      }),
    ),
  ),
  pendingAuthorizationState: vi.fn(() => PENDING_STATE),
  completeAuthorization: vi.fn(() => Promise.resolve(ok(undefined))),
  fetchPlaylist: vi.fn(() =>
    Promise.resolve(err(appError('VALIDATION', '未使用'))),
  ),
  searchTracks: vi.fn(() => Promise.resolve(err(appError('VALIDATION', '未使用')))),
  commitPlaylist: vi.fn(() =>
    Promise.resolve(err(appError('VALIDATION', '未使用'))),
  ),
  ...overrides,
});

const buildProjector = (): SpotifyLinkProjector & {
  readonly failedSpy: ReturnType<typeof vi.fn>;
  readonly authorizedSpy: ReturnType<typeof vi.fn>;
} => {
  const failedSpy = vi.fn();
  const authorizedSpy = vi.fn();
  return {
    reset: vi.fn(),
    restore: vi.fn(),
    setPendingAuth: vi.fn(),
    markAuthorized: authorizedSpy,
    markAuthorizationFailed: failedSpy,
    markPermanentFailure: vi.fn(),
    failedSpy,
    authorizedSpy,
  };
};

const buildResponse = (
  overrides: Partial<SpotifyCallbackResponseLike> = {},
): {
  readonly res: SpotifyCallbackResponseLike;
  readonly statuses: () => readonly number[];
  readonly bodies: () => readonly string[];
} => {
  const statusRef: MutableRef<readonly number[]> = { current: [] };
  const bodyRef: MutableRef<readonly string[]> = { current: [] };
  const res: SpotifyCallbackResponseLike = {
    status: (code: number) => {
      // eslint-disable-next-line functional/immutable-data -- test fixture: status の観察ログ累積
      statusRef.current = [...statusRef.current, code];
      return undefined;
    },
    type: () => undefined,
    send: (body: string) => {
      // eslint-disable-next-line functional/immutable-data -- test fixture: 応答 body の観察ログ累積
      bodyRef.current = [...bodyRef.current, body];
      return undefined;
    },
    ...overrides,
  };
  return {
    res,
    statuses: (): readonly number[] => statusRef.current,
    bodies: (): readonly string[] => bodyRef.current,
  };
};

// mount ハンドラは同期戻りのため、内部の非同期処理が終わるまで待つ。
// microtask 数は経路(モック / 実 gateway)で変わるため、macrotask 1 つ分まで進めて待ち切る。
const flush = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

describe('createSpotifyCallbackHandler', () => {
  it('state が一致すれば code を交換し成功応答を返す(成功の射影は gateway 通知に任せる)', async () => {
    const gateway = buildGateway();
    const projector = buildProjector();
    const handler = createSpotifyCallbackHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      gateway,
      projector,
      logger: { warn: vi.fn() },
    });
    const response = buildResponse();

    handler({ query: { code: 'fake-code', state: PENDING_STATE } }, response.res);
    await flush();

    // redirect URI は gateway が認可開始時に保持した値を使うため、引数は code と state だけ。
    expect(gateway.completeAuthorization).toHaveBeenCalledWith(
      'fake-code',
      PENDING_STATE,
    );
    expect(response.statuses()).toEqual([200]);
    expect(response.bodies()[0]).toContain('接続しました');
    // 成功時の spotifyLink 反映は gateway の onAuthorized 通知が担う(二重書込を作らない)。
    expect(projector.authorizedSpy).not.toHaveBeenCalled();
    expect(projector.failedSpy).not.toHaveBeenCalled();
  });

  it('state 不一致の野良アクセスは warn のみで lastError を書かない', async () => {
    const gateway = buildGateway();
    const projector = buildProjector();
    const warn = vi.fn();
    const handler = createSpotifyCallbackHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      gateway,
      projector,
      logger: { warn },
    });
    const response = buildResponse();

    handler(
      { query: { code: 'fake-code', state: 'someone-elses-state' } },
      response.res,
    );
    await flush();

    expect(gateway.completeAuthorization).not.toHaveBeenCalled();
    expect(projector.failedSpy).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(response.statuses()).toEqual([400]);
  });

  it('進行中の認可が無ければ(state を持たない到達)何も書かない', async () => {
    const gateway = buildGateway({
      pendingAuthorizationState: vi.fn(() => undefined),
    });
    const projector = buildProjector();
    const handler = createSpotifyCallbackHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      gateway,
      projector,
      logger: { warn: vi.fn() },
    });
    const response = buildResponse();

    handler({ query: {} }, response.res);
    await flush();

    expect(gateway.completeAuthorization).not.toHaveBeenCalled();
    expect(projector.failedSpy).not.toHaveBeenCalled();
  });

  it('利用者が拒否した(error クエリ)場合は lastError を書いて失敗応答を返す', async () => {
    const gateway = buildGateway();
    const projector = buildProjector();
    const handler = createSpotifyCallbackHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      gateway,
      projector,
      logger: { warn: vi.fn() },
    });
    const response = buildResponse();

    handler(
      { query: { error: 'access_denied', state: PENDING_STATE } },
      response.res,
    );
    await flush();

    expect(gateway.completeAuthorization).not.toHaveBeenCalled();
    expect(projector.failedSpy).toHaveBeenCalledTimes(1);
    expect(response.statuses()).toEqual([400]);
    expect(response.bodies()[0]).toContain('再試行してください');
  });

  it('code が無ければ lastError を書いて失敗応答を返す', async () => {
    const gateway = buildGateway();
    const projector = buildProjector();
    const handler = createSpotifyCallbackHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      gateway,
      projector,
      logger: { warn: vi.fn() },
    });
    const response = buildResponse();

    handler({ query: { state: PENDING_STATE } }, response.res);
    await flush();

    expect(gateway.completeAuthorization).not.toHaveBeenCalled();
    expect(projector.failedSpy).toHaveBeenCalledTimes(1);
    expect(response.statuses()).toEqual([400]);
  });

  it('トークン交換が失敗したら lastError を書いて失敗応答を返す', async () => {
    const gateway = buildGateway({
      completeAuthorization: vi.fn(() =>
        Promise.resolve(err(appError('EXTERNAL', 'status 400'))),
      ),
    });
    const projector = buildProjector();
    const handler = createSpotifyCallbackHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      gateway,
      projector,
      logger: { warn: vi.fn() },
    });
    const response = buildResponse();

    handler({ query: { code: 'fake-code', state: PENDING_STATE } }, response.res);
    await flush();

    expect(projector.failedSpy).toHaveBeenCalledTimes(1);
    expect(response.statuses()).toEqual([400]);
  });

  it('応答本文に query の値を埋め込まない(反射を作らない)', async () => {
    const handler = createSpotifyCallbackHandler({
      errorReporter: NOOP_ERROR_REPORTER,
      gateway: buildGateway(),
      projector: buildProjector(),
      logger: { warn: vi.fn() },
    });
    const response = buildResponse();

    handler(
      { query: { code: '<script>alert(1)</script>', state: PENDING_STATE } },
      response.res,
    );
    await flush();

    expect(response.bodies()[0]).not.toContain('script');
  });

  describe('想定外例外', () => {
    it('処理中に例外が出ても warn の上で失敗応答を返す(ブラウザをぶら下げない)', async () => {
      const gateway = buildGateway({
        pendingAuthorizationState: vi.fn(() => {
          throw new Error('想定外');
        }),
      });
      const warn = vi.fn();
      const handler = createSpotifyCallbackHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        gateway,
        projector: buildProjector(),
        logger: { warn },
      });
      const response = buildResponse();

      expect(() => {
        handler(
          { query: { code: 'fake-code', state: PENDING_STATE } },
          response.res,
        );
      }).not.toThrow();
      await flush();

      expect(warn).toHaveBeenCalledTimes(1);
      expect(response.statuses()).toEqual([400]);
      expect(response.bodies()[0]).toContain('再試行してください');
    });

    it('失敗応答の送信自体が失敗しても warn に留めて throw しない', async () => {
      const gateway = buildGateway({
        pendingAuthorizationState: vi.fn(() => {
          throw new Error('想定外');
        }),
      });
      const warn = vi.fn();
      const handler = createSpotifyCallbackHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        gateway,
        projector: buildProjector(),
        logger: { warn },
      });
      const response = buildResponse({
        send: () => {
          throw new Error('ERR_HTTP_HEADERS_SENT');
        },
      });

      handler({ query: { code: 'fake-code', state: PENDING_STATE } }, response.res);
      await flush();

      expect(warn).toHaveBeenCalledTimes(2);
    });
  });

  describe('実 gateway との結合(redirect URI の一致)', () => {
    // 認可開始時の redirect URI がトークン交換にそのまま使われることを実 gateway 越しに固定する。
    // 要求ヘッダから復元する実装では別 Host のコールバックで値がずれるため、本テストで弁別できる。
    it('begin 時と異なる Host でコールバックが来ても begin 時の redirect URI で交換する', async () => {
      const bodiesRef: MutableRef<readonly string[]> = { current: [] };
      const httpFetch: SpotifyHttpFetch = (_url, init) => {
        // eslint-disable-next-line functional/immutable-data -- test fixture: 要求 body の観察ログ累積
        bodiesRef.current = [...bodiesRef.current, init?.body ?? ''];
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              access_token: 'fake-access-token',
              expires_in: 3600,
              refresh_token: 'fake-refresh-token',
            }),
          headers: { get: (): string | null => null },
        });
      };
      const tokenStore: SpotifyTokenStore = {
        load: () => Promise.resolve(undefined),
        save: () => Promise.resolve(ok(undefined)),
        clear: () => Promise.resolve(ok(undefined)),
      };
      const gateway = createSpotifyWebApiGateway({
      notifier: { onPendingAuthorizationChange: vi.fn(), onAuthorized: vi.fn(), onPermanentFailure: vi.fn() },
        errorReporter: NOOP_ERROR_REPORTER,
        clientId: 'fake-client-id',
        tokenStore,
        httpFetch,
      });
      const handler = createSpotifyCallbackHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        gateway,
        projector: buildProjector(),
        logger: { warn: vi.fn() },
      });

      const started = await gateway.beginAuthorization(
        'http://127.0.0.1:9090/spotify/callback',
      );
      if (!started.success) throw new Error('認可開始に失敗');

      // 別 Host / 別 scheme を騙るヘッダ付きの到達を模す(本実装はヘッダを参照しない)。
      const request: SpotifyCallbackRequestLike & {
        readonly headers: Readonly<Record<string, string>>;
      } = {
        query: { code: 'fake-code', state: started.data.state },
        headers: { host: 'evil.example.test', 'x-forwarded-proto': 'https' },
      };
      const response = buildResponse();
      handler(request, response.res);
      await flush();

      const form = new URLSearchParams(bodiesRef.current[0] ?? '');
      expect(form.get('redirect_uri')).toBe(
        'http://127.0.0.1:9090/spotify/callback',
      );
      expect(response.statuses()).toEqual([200]);
    });
  });
});

const createSpotifyCallbackHandler = (deps: ErrorReportingDeps & {
  readonly gateway: SpotifyWebApiGateway;
  readonly projector: SpotifyLinkProjector;
  readonly logger: { readonly warn: (message: string) => void };
}): ReturnType<typeof bindSpotifyCallbackHandler> => bindSpotifyCallbackHandler({
  errorReporter: deps.errorReporter, logger: deps.logger,
  completeSpotifyAuthorizationUseCase: new CompleteSpotifyAuthorizationUseCase({
    session: deps.gateway, markAuthorizationFailed: deps.projector.markAuthorizationFailed, warn: deps.logger.warn,
  }),
});
