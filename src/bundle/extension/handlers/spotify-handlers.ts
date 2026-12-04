import type { BeginSpotifyAuthorizationUseCase } from '@/application/begin-spotify-authorization-use-case';
import type { SpotifyBeginAuthResultDTO } from '@/application/spotify-authorization-contract';
import { spotifyBeginAuthMessage } from '@/application/spotify-authorization-contract';
import type {
  SpotifyCommitResultDTO,
  SpotifyPlaylistViewDTO,
  SpotifyTrackDTO,
} from '@/application/spotify-playlist-contract';
import {
  spotifyFetchPlaylistMessage,
  spotifySearchTracksMessage,
  spotifyCommitPlaylistMessage,
} from '@/application/spotify-playlist-contract';
import type { SpotifyPlaylistGateway } from '@/application/spotify-playlist-gateway';
import type { AckLike } from '@/bundle/extension/respond';
import { catchInternal, respondAck } from '@/bundle/extension/respond';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr } from '@/domain/shared/result';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';

type SpotifyHandlerDeps = ErrorReportingDeps & {
  readonly gateway: SpotifyPlaylistGateway;
  // 連携のオプトイン鍵。未設定(undefined)は全 handler が VALIDATION を返す。
  readonly clientId?: string;
  // 操作対象プレイリストの id(BGM_PLAYLIST_URI から導出)。未設定は VALIDATION。
  readonly playlistId?: string;
};

const notConfigured = <T>(): Result<T, AppError> =>
  err(
    appError(
      'VALIDATION',
      'Spotify 連携が未設定です(SPOTIFY_CLIENT_ID を確認してください)',
    ),
  );

const noPlaylist = <T>(): Result<T, AppError> =>
  err(
    appError(
      'VALIDATION',
      '対象プレイリストが未設定です(BGM_PLAYLIST_URI を確認してください)',
    ),
  );

// spotify:beginAuth。認可 URL を ack で返し、承認待ちを立てて 5 分後に自動解除する。
export const createSpotifyBeginAuthHandler = (
  deps: ErrorReportingDeps & {
    readonly beginSpotifyAuthorizationUseCase: BeginSpotifyAuthorizationUseCase;
    readonly clientId: string | undefined;
  },
): ((payload: unknown, ack?: AckLike) => Promise<void>) => {
  const execute = async (
    payload: unknown,
  ): Promise<Result<SpotifyBeginAuthResultDTO, AppError>> => {
    if (deps.clientId === undefined) return notConfigured();
    const parsed = spotifyBeginAuthMessage.parse(payload);
    if (isErr(parsed)) return parsed;

    return deps.beginSpotifyAuthorizationUseCase.execute(parsed.data.origin);
  };

  return async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(
      () => execute(payload),
      spotifyBeginAuthMessage.name,
      deps.errorReporter,
    );
    respondAck(ack, result);
  };
};

// spotify:fetchPlaylist。設定プレイリストの一覧を ack で返す。
export const createSpotifyFetchPlaylistHandler =
  (deps: SpotifyHandlerDeps) =>
  async (_payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(
      () => executeFetchPlaylist(deps),
      spotifyFetchPlaylistMessage.name,
      deps.errorReporter,
    );
    respondAck(ack, result);
  };

const executeFetchPlaylist = (
  deps: SpotifyHandlerDeps,
): Promise<Result<SpotifyPlaylistViewDTO, AppError>> => {
  if (deps.clientId === undefined) {
    return Promise.resolve(notConfigured<SpotifyPlaylistViewDTO>());
  }
  if (deps.playlistId === undefined) {
    return Promise.resolve(noPlaylist<SpotifyPlaylistViewDTO>());
  }
  return deps.gateway.fetchPlaylist(deps.playlistId);
};

// spotify:searchTracks。検索結果(上位 10 件・新規登録クライアントの limit 上限)を ack で返す。
export const createSpotifySearchTracksHandler =
  (deps: SpotifyHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(
      () => executeSearchTracks(deps, payload),
      spotifySearchTracksMessage.name,
      deps.errorReporter,
    );
    respondAck(ack, result);
  };

const executeSearchTracks = async (
  deps: SpotifyHandlerDeps,
  payload: unknown,
): Promise<Result<readonly SpotifyTrackDTO[], AppError>> => {
  if (deps.clientId === undefined) return notConfigured();
  const parsed = spotifySearchTracksMessage.parse(payload);
  if (isErr(parsed)) return parsed;
  return deps.gateway.searchTracks(parsed.data.query);
};

// spotify:commitPlaylist。曲順を全置換し新しい snapshot を ack で返す(競合は CONFLICT)。
export const createSpotifyCommitPlaylistHandler =
  (deps: SpotifyHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(
      () => executeCommitPlaylist(deps, payload),
      spotifyCommitPlaylistMessage.name,
      deps.errorReporter,
    );
    respondAck(ack, result);
  };

const executeCommitPlaylist = async (
  deps: SpotifyHandlerDeps,
  payload: unknown,
): Promise<Result<SpotifyCommitResultDTO, AppError>> => {
  if (deps.clientId === undefined) return notConfigured();
  if (deps.playlistId === undefined) return noPlaylist();
  const parsed = spotifyCommitPlaylistMessage.parse(payload);
  if (isErr(parsed)) return parsed;
  return deps.gateway.commitPlaylist(
    deps.playlistId,
    parsed.data.expectedSnapshotId,
    parsed.data.expectedTrackUris,
    parsed.data.trackUris,
  );
};
