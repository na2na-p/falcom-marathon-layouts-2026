import { z } from 'zod';

import { toSpotifyConnectionExpiry } from '@/application/spotify-connection-expiry';
import type { SpotifyConnectionStatusDto } from '@/application/spotify-connection-status';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';
import type {
  SpotifyHttpAttempt,
  SpotifyHttpClient,
} from '@/infrastructure/spotify/spotify-http';
import { SPOTIFY_TOKEN_ENDPOINT } from '@/infrastructure/spotify/spotify-pkce';
import type {
  SpotifyTokenSnapshot,
  SpotifyTokenStore,
} from '@/infrastructure/spotify/spotify-token-store';

export type SpotifyLinkNotifier = {
  readonly onPendingAuthorizationChange: (pending: boolean) => void;
  readonly onAuthorized: (authorizedAt: string) => void;
  readonly onPermanentFailure: (message: string) => void;
};

type SpotifyTokenSession = {
  readonly restoreConnection: () => Promise<SpotifyConnectionStatusDto>;
  // 有効なアクセストークンを返す。期限が近ければ更新し、未認可なら VALIDATION。
  readonly ensureAccessToken: () => Promise<Result<string, AppError>>;
  // 認可コードを交換してトークンを永続する(成功時は onAuthorized を通知する)。
  readonly exchangeAuthorizationCode: (params: {
    readonly code: string;
    readonly redirectUri: string;
    readonly codeVerifier: string;
  }) => Promise<Result<void, AppError>>;
};

type SpotifyTokenSessionDeps = {
  readonly clientId: string;
  readonly tokenStore: SpotifyTokenStore;
  readonly http: SpotifyHttpClient;
  readonly nowMs: () => number;
  readonly notifier: SpotifyLinkNotifier;
  readonly warn: (message: string) => void;
};

const REFRESH_MARGIN_MS = 5 * 60 * 1000;

const tokenResponseSchema = z
  .object({
    access_token: z.string(),
    expires_in: z.number(),
    // 更新応答では返らないこともある(返れば差し替え・無ければ既存を維持)。
    refresh_token: z.string().optional(),
  })
  .readonly();

const errorBodySchema = z.object({ error: z.string().optional() }).readonly();

const isInvalidGrant = (body: unknown): boolean => {
  const parsed = errorBodySchema.safeParse(body);
  return parsed.success && parsed.data.error === 'invalid_grant';
};

export const createSpotifyTokenSession = (
  deps: SpotifyTokenSessionDeps,
): SpotifyTokenSession => {
  const tokensRef: MutableRef<SpotifyTokenSnapshot | undefined> = {
    current: undefined,
  };
  const loadedRef: MutableRef<boolean> = { current: false };
  const loadingRef: MutableRef<Promise<SpotifyTokenSnapshot | undefined> | undefined> = { current: undefined };
  const refreshRef: MutableRef<Promise<Result<string, AppError>> | undefined> = {
    current: undefined,
  };

  const postToken = (
    form: Readonly<Record<string, string>>,
    label: string,
  ): Promise<Result<SpotifyHttpAttempt, AppError>> =>
    deps.http.send(
      SPOTIFY_TOKEN_ENDPOINT,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(form).toString(),
      },
      label,
    );

  const loadTokens = (): Promise<SpotifyTokenSnapshot | undefined> => {
    if (loadedRef.current) return Promise.resolve(tokensRef.current);
    if (loadingRef.current !== undefined) return loadingRef.current;
    const loading = deps.tokenStore.load().then((loaded): SpotifyTokenSnapshot | undefined => {
      // 認可完了が先行した場合、古い永続値で上書きしない。
      if (!loadedRef.current) {
        // eslint-disable-next-line functional/immutable-data -- 読込結果はセッション内だけに保持する
        tokensRef.current = loaded;
        // eslint-disable-next-line functional/immutable-data -- 読込済みのセッションはストアを再参照しない
        loadedRef.current = true;
      }
      return tokensRef.current;
    }).finally(() => {
      // eslint-disable-next-line functional/immutable-data -- 完了した読込の参照を残さない
      loadingRef.current = undefined;
    });
    // eslint-disable-next-line functional/immutable-data -- 復元と操作は同じ初回読込を待つ
    loadingRef.current = loading;
    return loading;
  };

  const storeTokens = async (next: SpotifyTokenSnapshot): Promise<void> => {
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 有効なトークン一式の差し替え
    tokensRef.current = next;
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 読込済み扱い(以後 store を読み直さない)
    loadedRef.current = true;
    const saved = await deps.tokenStore.save(next);
    // 保存失敗でも本プロセスの操作は継続できるため接続は切らない(再起動後に再認可が必要になる)。
    if (isErr(saved)) {
      deps.warn(`spotify: トークンの保存に失敗しました ${saved.error.message}`);
    }
  };

  const dropTokens = async (): Promise<void> => {
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 恒久失敗でトークンを破棄
    tokensRef.current = undefined;
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 破棄後も store を読み直さない(未認可確定)
    loadedRef.current = true;
    const cleared = await deps.tokenStore.clear();
    if (isErr(cleared)) {
      deps.warn(`spotify: トークンの削除に失敗しました ${cleared.error.message}`);
    }
  };

  const toExpiresAt = (expiresInSeconds: number): string =>
    new Date(deps.nowMs() + expiresInSeconds * 1000).toISOString();

  const performRefresh = async (
    snapshot: SpotifyTokenSnapshot,
  ): Promise<Result<string, AppError>> => {
    const res = await postToken(
      {
        grant_type: 'refresh_token',
        refresh_token: snapshot.refreshToken,
        client_id: deps.clientId,
      },
      'Spotify のトークン更新',
    );
    // 通信断: 接続状態は維持したまま EXTERNAL(呼出側で再試行できる)。
    if (isErr(res)) return res;

    if (!res.data.ok) {
      if (isInvalidGrant(res.data.body)) {
        await dropTokens();
        deps.notifier.onPermanentFailure(
          'Spotify の認可が失効しました。ダッシュボードから再接続してください。',
        );
        return err(
          appError('VALIDATION', 'Spotify の認可が失効しました(再接続が必要です)'),
        );
      }
      return err(
        appError(
          'EXTERNAL',
          `Spotify のトークン更新に失敗しました(status ${res.data.status})`,
        ),
      );
    }

    const parsed = tokenResponseSchema.safeParse(res.data.body);
    if (!parsed.success) {
      return err(
        appError('EXTERNAL', 'Spotify のトークン更新応答の形式が不正です'),
      );
    }
    const next: SpotifyTokenSnapshot = {
      accessToken: parsed.data.access_token,
      accessTokenExpiresAt: toExpiresAt(parsed.data.expires_in),
      // 更新でリフレッシュトークンが返らない場合は既存を維持する(ローテーション有無の両対応)。
      refreshToken: parsed.data.refresh_token ?? snapshot.refreshToken,
      authorizedAt: snapshot.authorizedAt,
    };
    await storeTokens(next);
    return ok(next.accessToken);
  };

  // single-flight: 進行中の更新があれば同じ Promise を共有する。
  // リフレッシュトークンがローテーションされる環境では、並行して 2 回更新すると
  // 後発が invalid_grant(誤った恒久失敗)を引き起こすため必ず 1 本に束ねる。
  const refreshAccessToken = (
    snapshot: SpotifyTokenSnapshot,
  ): Promise<Result<string, AppError>> => {
    const inFlight = refreshRef.current;
    if (inFlight !== undefined) return inFlight;
    const started = (async (): Promise<Result<string, AppError>> => {
      try {
        return await performRefresh(snapshot);
      } finally {
        // eslint-disable-next-line functional/immutable-data -- 内部状態: 完了した single-flight を解放
        refreshRef.current = undefined;
      }
    })();
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 進行中 refresh の共有
    refreshRef.current = started;
    return started;
  };

  return {
    restoreConnection: async (): Promise<SpotifyConnectionStatusDto> => {
      const snapshot = await loadTokens();
      return snapshot === undefined
        ? { connected: false, authorizedAt: '', expiresAt: '' }
        : {
            connected: true, authorizedAt: snapshot.authorizedAt,
            expiresAt: toSpotifyConnectionExpiry(snapshot.authorizedAt),
          };
    },
    ensureAccessToken: async (): Promise<Result<string, AppError>> => {
      const snapshot = await loadTokens();
      if (snapshot === undefined) {
        return err(
          appError(
            'VALIDATION',
            'Spotify が未接続です(ダッシュボードから接続してください)',
          ),
        );
      }
      const expiresAtMs = Date.parse(snapshot.accessTokenExpiresAt);
      const usable =
        !Number.isNaN(expiresAtMs) &&
        expiresAtMs - deps.nowMs() > REFRESH_MARGIN_MS;
      if (usable) return ok(snapshot.accessToken);
      return refreshAccessToken(snapshot);
    },

    exchangeAuthorizationCode: async (params): Promise<Result<void, AppError>> => {
      const res = await postToken(
        {
          grant_type: 'authorization_code',
          code: params.code,
          redirect_uri: params.redirectUri,
          client_id: deps.clientId,
          code_verifier: params.codeVerifier,
        },
        'Spotify の認可',
      );
      if (isErr(res)) return res;
      if (!res.data.ok) {
        return err(
          appError(
            'EXTERNAL',
            `Spotify の認可に失敗しました(status ${res.data.status})`,
          ),
        );
      }
      const parsed = tokenResponseSchema.safeParse(res.data.body);
      // 認可コード交換ではリフレッシュトークンが必ず返る(欠落は応答形式の異常)。
      if (!parsed.success || parsed.data.refresh_token === undefined) {
        return err(appError('EXTERNAL', 'Spotify の認可応答の形式が不正です'));
      }

      const authorizedAt = new Date(deps.nowMs()).toISOString();
      await storeTokens({
        accessToken: parsed.data.access_token,
        accessTokenExpiresAt: toExpiresAt(parsed.data.expires_in),
        refreshToken: parsed.data.refresh_token,
        authorizedAt,
      });
      deps.notifier.onAuthorized(authorizedAt);
      return ok(undefined);
    },
  };
};
