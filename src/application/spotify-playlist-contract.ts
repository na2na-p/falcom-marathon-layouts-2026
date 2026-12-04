import { z } from 'zod';

import { defineMessageOperation } from '@/application/message-operation';

export type SpotifyTrackDTO = {
  readonly trackUri: string;
  readonly trackName: string;
  readonly artistNames: readonly string[];
  readonly albumName: string;
};

// プレイリスト 1 本の一覧ビュー。snapshotId は確定(commit)時の楽観ロックに使う。
export type SpotifyPlaylistViewDTO = {
  readonly name: string;
  readonly snapshotId: string;
  readonly totalCount: number;
  readonly items: readonly SpotifyTrackDTO[];
};

export type SpotifyCommitResultDTO = { readonly snapshotId: string };

export const spotifyFetchPlaylistMessage = defineMessageOperation<SpotifyPlaylistViewDTO>()(
  'spotify:fetchPlaylist', z.undefined(),
);

const searchTracksSchema = z
  .object({
    query: z
      .string()
      .min(1, '検索語を入力してください')
      .max(100, '検索語は 100 文字以内で入力してください'),
  })
  .readonly();

export const spotifySearchTracksMessage = defineMessageOperation<readonly SpotifyTrackDTO[]>()(
  'spotify:searchTracks', searchTracksSchema,
);

const commitPlaylistSchema = z
  .object({
    expectedSnapshotId: z
      .string()
      .min(1, '取得時のプレイリスト状態が不明です(再取得してください)'),
    expectedTrackUris: z.array(z.string().min(1)).readonly(),
    trackUris: z.array(
      z
        .string()
        .regex(/^spotify:track:[A-Za-z0-9]+$/u, '楽曲の指定が不正です'),
    ).readonly(),
  })
  .readonly();

export const spotifyCommitPlaylistMessage = defineMessageOperation<SpotifyCommitResultDTO>()(
  'spotify:commitPlaylist', commitPlaylistSchema,
);

export type SpotifyCommitPlaylistPayload = z.infer<typeof spotifyCommitPlaylistMessage.requestSchema>;
