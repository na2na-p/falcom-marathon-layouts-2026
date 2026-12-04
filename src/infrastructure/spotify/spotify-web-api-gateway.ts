import { z } from 'zod';

import { createSpotifyAuthorizationSession } from '@/application/spotify-authorization-session';
import type { SpotifyAuthorizationSessionPort } from '@/application/spotify-authorization-session-port';
import type { SpotifyConnectionRestorationPort } from '@/application/spotify-connection-restoration-port';
import type {
  SpotifyTrackDTO,
  SpotifyPlaylistViewDTO,
  SpotifyCommitResultDTO,
} from '@/application/spotify-playlist-contract';
import type { SpotifyPlaylistGateway } from '@/application/spotify-playlist-gateway';
import type { AppError } from '@/domain/shared/app-error';
import { appError, appErrorWithDetails } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import type {
  SpotifyHttpInit,
} from '@/infrastructure/spotify/spotify-http';
import { createSpotifyHttpClient } from '@/infrastructure/spotify/spotify-http';
import { buildAuthorizeUrl, createAuthState, createCodeVerifier, toCodeChallenge,
} from '@/infrastructure/spotify/spotify-pkce';
import type { SpotifyLinkNotifier } from '@/infrastructure/spotify/spotify-token-session';
import { createSpotifyTokenSession } from '@/infrastructure/spotify/spotify-token-session';
import type { SpotifyTokenStore } from '@/infrastructure/spotify/spotify-token-store';

type SpotifyWebApiGateway = SpotifyPlaylistGateway & SpotifyAuthorizationSessionPort
  & SpotifyConnectionRestorationPort & Disposable;

type SpotifyWebApiGatewayLogger = {
  readonly warn: (message: string) => void;
};

type SpotifyWebApiGatewayDeps = ErrorReportingDeps & {
  readonly clientId: string;
  readonly tokenStore: SpotifyTokenStore;
  readonly notifier: SpotifyLinkNotifier;
  readonly logger?: SpotifyWebApiGatewayLogger;
};

const API_BASE = 'https://api.spotify.com/v1';

const PAGE_LIMIT = 100;

const SEARCH_LIMIT = 10;

const playlistHeadSchema = z
  .object({ name: z.string(), snapshot_id: z.string() })
  .readonly();

const snapshotSchema = z.object({ snapshot_id: z.string() }).readonly();

const spotifyErrorSchema = z.object({
  error: z.object({ status: z.number(), message: z.string() }),
});

const itemSchema = z
  .object({
    uri: z.string(),
    name: z.string(),
    artists: z.array(z.object({ name: z.string() })).optional(),
    album: z.object({ name: z.string() }).optional(),
  })
  .readonly();

const itemsPageSchema = z
  .object({
    total: z.number(),
    items: z.array(z.object({ item: itemSchema.nullish() })),
  })
  .readonly();

const searchResultSchema = z
  .object({ tracks: z.object({ items: z.array(itemSchema.nullish()) }) })
  .readonly();

type RawItem = z.infer<typeof itemSchema>;

const toTrack = (raw: RawItem): SpotifyTrackDTO => ({
  trackUri: raw.uri,
  trackName: raw.name,
  artistNames: (raw.artists ?? []).map((artist) => artist.name),
  albumName: raw.album?.name ?? '',
});

export const createUnconfiguredSpotifyWebApiGateway =
  ( ): SpotifyWebApiGateway => {
    const reject: AppError = appError(
      'VALIDATION',
      'Spotify 連携が未設定です(SPOTIFY_CLIENT_ID を確認してください)',
    );
    return {
      [Symbol.dispose]: (): void => undefined,
      dismissAuthorization: (): void => undefined,
      restoreConnection: () => Promise.resolve({ connected: false, authorizedAt: '', expiresAt: '' }),
      beginAuthorization: () => Promise.resolve(err(reject)),
      pendingAuthorizationState: (): string | undefined => undefined,
      completeAuthorization: () => Promise.resolve(err(reject)),
      fetchPlaylist: () => Promise.resolve(err(reject)),
      searchTracks: () => Promise.resolve(err(reject)),
      commitPlaylist: () => Promise.resolve(err(reject)),
    };
  };

type UriChunks = readonly (readonly string[])[];

export const createSpotifyWebApiGateway = (
  deps: SpotifyWebApiGatewayDeps,
 ): SpotifyWebApiGateway => {
  const nowMs = (): number => Date.now();
  const warn = (message: string): void => {
    deps.logger?.warn(message);
  };
  const http = createSpotifyHttpClient({
    errorReporter: deps.errorReporter,
  });
  const session = createSpotifyTokenSession({
    clientId: deps.clientId,
    tokenStore: deps.tokenStore,
    http,
    nowMs,
    notifier: deps.notifier,
    warn,
  });

  const authorization = createSpotifyAuthorizationSession({
    nowMs, onPendingChange: deps.notifier.onPendingAuthorizationChange,
    createAttempt: (redirectUri) => {
      const verifier = createCodeVerifier();
      const state = createAuthState();
      return {
        state,
        authorizeUrl: buildAuthorizeUrl({
          clientId: deps.clientId, redirectUri, state, codeChallenge: toCodeChallenge(verifier),
        }),
        exchange: (code): Promise<Result<void, AppError>> => session.exchangeAuthorizationCode({
          code, redirectUri, codeVerifier: verifier,
        }),
      };
    },
  });

  // 認可済みのアクセストークンを添えて Web API を 1 回叩く。非 2xx は EXTERNAL に畳む。
  const callApi = async (
    path: string,
    init: SpotifyHttpInit,
    label: string,
  ): Promise<Result<unknown, AppError>> => {
    const token = await session.ensureAccessToken();
    if (isErr(token)) return token;
    const res = await http.send(
      `${API_BASE}${path}`,
      {
        ...init,
        headers: {
          authorization: `Bearer ${token.data}`,
          'content-type': 'application/json',
        },
      },
      label,
    );
    if (isErr(res)) return res;
    if (!res.data.ok) {
      const parsed = spotifyErrorSchema.safeParse(res.data.body);
      return err(
        appError(
          'EXTERNAL',
          `${label}に失敗しました(Spotify が status ${res.data.status} を返しました)`,
          parsed.success
            ? `Spotify status ${parsed.data.error.status}: ${parsed.data.error.message.slice(0, 200)}`
            : undefined,
        ),
      );
    }
    return ok(res.data.body);
  };

  const fetchPlaylistHead = async (
    playlistId: string,
  ): Promise<
    Result<{ readonly name: string; readonly snapshotId: string }, AppError>
  > => {
    const body = await callApi(
      `/playlists/${encodeURIComponent(playlistId)}`,
      { method: 'GET' },
      'プレイリストの取得',
    );
    if (isErr(body)) return body;
    const parsed = playlistHeadSchema.safeParse(body.data);
    if (!parsed.success) {
      return err(appError('EXTERNAL', 'プレイリストの応答の形式が不正です'));
    }
    return ok({ name: parsed.data.name, snapshotId: parsed.data.snapshot_id });
  };

  // items をページングで全件取得する。offset は「取得済みの生項目数」で進める
  // (null 項目を捨てた件数で進めると total に到達せず終わらないため)。
  const collectItems = async (
    playlistId: string,
    offset: number,
    acc: readonly SpotifyTrackDTO[],
  ): Promise<Result<readonly SpotifyTrackDTO[], AppError>> => {
    const body = await callApi(
      `/playlists/${encodeURIComponent(playlistId)}/items?limit=${PAGE_LIMIT}&offset=${offset}`,
      { method: 'GET' },
      'プレイリストの取得',
    );
    if (isErr(body)) return body;
    const parsed = itemsPageSchema.safeParse(body.data);
    if (!parsed.success) {
      return err(appError('EXTERNAL', 'プレイリスト項目の応答の形式が不正です'));
    }
    const page = parsed.data.items.flatMap((entry) =>
      entry.item === null || entry.item === undefined ? [] : [toTrack(entry.item)],
    );
    const merged = [...acc, ...page];
    const nextOffset = offset + parsed.data.items.length;
    if (parsed.data.items.length === 0 || nextOffset >= parsed.data.total) {
      return ok(merged);
    }
    return collectItems(playlistId, nextOffset, merged);
  };

  // 3 段取得列: ①本体 GET(name/snapshot)→②items 全件→③本体 GET 再照合。
  // 取得途中の編集で継ぎ目のある一覧を返さないため、snapshot 不一致なら 1 回だけやり直す。
  const fetchPlaylistOnce = async (
    playlistId: string,
    retriesLeft: number,
  ): Promise<Result<SpotifyPlaylistViewDTO, AppError>> => {
    const head = await fetchPlaylistHead(playlistId);
    if (isErr(head)) return head;
    const items = await collectItems(playlistId, 0, []);
    if (isErr(items)) return items;
    const recheck = await fetchPlaylistHead(playlistId);
    if (isErr(recheck)) return recheck;

    if (recheck.data.snapshotId !== head.data.snapshotId) {
      if (retriesLeft <= 0) {
        return err(
          appError(
            'EXTERNAL',
            'プレイリストの取得中に変更が続いたため一覧を確定できませんでした',
          ),
        );
      }
      return fetchPlaylistOnce(playlistId, retriesLeft - 1);
    }

    return ok({
      name: head.data.name,
      snapshotId: head.data.snapshotId,
      // ページング結合後の実件数を単一の真実にする(API の total とずれた場合も一覧と一致させる)。
      totalCount: items.data.length,
      items: items.data,
    });
  };

  const fetchPlaylist = (
    playlistId: string,
  ): Promise<Result<SpotifyPlaylistViewDTO, AppError>> =>
    fetchPlaylistOnce(playlistId, 1);

  // 100 件ずつの追補(POST)を先頭から順に流す。順序は Spotify 側の追加順で保存される。
  const appendChunks = async (
    playlistId: string,
    chunks: UriChunks,
    snapshotId: string,
  ): Promise<Result<string, AppError>> => {
    const head = chunks[0];
    if (head === undefined) return ok(snapshotId);
    const body = await callApi(
      `/playlists/${encodeURIComponent(playlistId)}/items`,
      { method: 'POST', body: JSON.stringify({ uris: head }) },
      'プレイリストの保存',
    );
    if (isErr(body)) return body;
    const parsed = snapshotSchema.safeParse(body.data);
    if (!parsed.success) {
      return err(appError('EXTERNAL', 'プレイリスト保存の応答の形式が不正です'));
    }
    return appendChunks(playlistId, chunks.slice(1), parsed.data.snapshot_id);
  };

  const chunkUris = (uris: readonly string[]): UriChunks =>
    uris.length === 0
      ? []
      : [uris.slice(0, PAGE_LIMIT), ...chunkUris(uris.slice(PAGE_LIMIT))];

  return {
    beginAuthorization: authorization.begin,
    pendingAuthorizationState: authorization.pendingState,
    completeAuthorization: authorization.complete,
    dismissAuthorization: authorization.dismiss,
    restoreConnection: session.restoreConnection,
    [Symbol.dispose]: authorization[Symbol.dispose],

    fetchPlaylist,

    searchTracks: async (
      query,
    ): Promise<Result<readonly SpotifyTrackDTO[], AppError>> => {
      const body = await callApi(
        `/search?q=${encodeURIComponent(query)}&type=track&limit=${SEARCH_LIMIT}`,
        { method: 'GET' },
        '楽曲の検索',
      );
      if (isErr(body)) return body;
      const parsed = searchResultSchema.safeParse(body.data);
      if (!parsed.success) {
        return err(appError('EXTERNAL', '楽曲検索の応答の形式が不正です'));
      }
      return ok(
        parsed.data.tracks.items.flatMap((item) =>
          item === null || item === undefined ? [] : [toTrack(item)],
        ),
      );
    },

    commitPlaylist: async (
      playlistId,
      expectedSnapshotId,
      expectedTrackUris,
      trackUris,
    ): Promise<Result<SpotifyCommitResultDTO, AppError>> => {
      const head = await fetchPlaylistHead(playlistId);
      if (isErr(head)) return head;

      if (head.data.snapshotId !== expectedSnapshotId) {
        const latest = await fetchPlaylist(playlistId);
        if (isErr(latest)) return latest;
        const latestUris = latest.data.items.map((item) => item.trackUri);
        if (
          latestUris.length !== expectedTrackUris.length ||
          latestUris.some((uri, index) => uri !== expectedTrackUris[index])
        ) {
          const differingIndex = latestUris.findIndex(
            (uri, index) => uri !== expectedTrackUris[index],
          );
          const firstDifferingIndex = differingIndex === -1
            ? latestUris.length
            : differingIndex;
          return err(
            appErrorWithDetails(
              'CONFLICT',
              'プレイリストが別の操作で変更されています',
              { latest: latest.data },
              `expectedSnapshotId=${expectedSnapshotId} headSnapshotId=${head.data.snapshotId} ` +
                `expectedCount=${expectedTrackUris.length} latestCount=${latestUris.length} ` +
                `firstDifferingIndex=${firstDifferingIndex}`,
            ),
          );
        }
      }

      // 先頭 100 件までを PUT で全置換し、残りを 100 件ずつ POST で追補する
      // (PUT は 1 回で 100 件までしか受け付けないため)。
      const replaced = await callApi(
        `/playlists/${encodeURIComponent(playlistId)}/items`,
        {
          method: 'PUT',
          body: JSON.stringify({ uris: trackUris.slice(0, PAGE_LIMIT) }),
        },
        'プレイリストの保存',
      );
      if (isErr(replaced)) return replaced;
      const parsed = snapshotSchema.safeParse(replaced.data);
      if (!parsed.success) {
        return err(appError('EXTERNAL', 'プレイリスト保存の応答の形式が不正です'));
      }

      const appended = await appendChunks(
        playlistId,
        chunkUris(trackUris.slice(PAGE_LIMIT)),
        parsed.data.snapshot_id,
      );
      if (isErr(appended)) return appended;
      return ok({ snapshotId: appended.data });
    },
  };
};
