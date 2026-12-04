import type {
  SpotifyTrackDTO,
  SpotifyPlaylistViewDTO,
  SpotifyCommitResultDTO,
} from '@/application/spotify-playlist-contract';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

export type SpotifyPlaylistGateway = {
  readonly fetchPlaylist: (
    playlistId: string,
  ) => Promise<Result<SpotifyPlaylistViewDTO, AppError>>;
  readonly searchTracks: (
    query: string,
  ) => Promise<Result<readonly SpotifyTrackDTO[], AppError>>;
  readonly commitPlaylist: (
    playlistId: string,
    expectedSnapshotId: string,
    expectedTrackUris: readonly string[],
    trackUris: readonly string[],
  ) => Promise<Result<SpotifyCommitResultDTO, AppError>>;
};
