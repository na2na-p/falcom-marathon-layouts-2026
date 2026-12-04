import { describe, expectTypeOf, it } from 'vitest';

import type { MessageTransport } from '@/application/message-operation';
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
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

const transport: MessageTransport = () => { throw new Error('型検証で送信は実行しない'); };

describe('SPOTIFY の送信契約', () => {
  it('spotifyFetchPlaylistMessage の要求と応答を契約に固定する', () => {
    expectTypeOf(spotifyFetchPlaylistMessage.send).toBeCallableWith(transport, undefined);
    expectTypeOf(spotifyFetchPlaylistMessage.send).returns.toEqualTypeOf<
      Promise<Result<SpotifyPlaylistViewDTO, AppError>>
    >();
    // @ts-expect-error 契約外の入力は送信できない。
    expectTypeOf(spotifyFetchPlaylistMessage.send).toBeCallableWith(transport, { invalid: true });
    // @ts-expect-error 呼出側で応答型を変更できない。
    expectTypeOf(spotifyFetchPlaylistMessage.send).returns.toEqualTypeOf<Promise<Result<string, AppError>>>();
  });

  it('spotifySearchTracksMessage の要求と応答を契約に固定する', () => {
    expectTypeOf(spotifySearchTracksMessage.send).toBeCallableWith(transport, { query: '楽曲' });
    expectTypeOf(spotifySearchTracksMessage.send).returns.toEqualTypeOf<
      Promise<Result<readonly SpotifyTrackDTO[], AppError>>
    >();
    // @ts-expect-error 契約外の入力は送信できない。
    expectTypeOf(spotifySearchTracksMessage.send).toBeCallableWith(transport, { invalid: true });
    // @ts-expect-error 呼出側で応答型を変更できない。
    expectTypeOf(spotifySearchTracksMessage.send).returns.toEqualTypeOf<Promise<Result<string, AppError>>>();
  });

  it('spotifyCommitPlaylistMessage の要求と応答を契約に固定する', () => {
    expectTypeOf(spotifyCommitPlaylistMessage.send).toBeCallableWith(transport, {
      expectedSnapshotId: 'snapshot', expectedTrackUris: [], trackUris: [],
    });
    expectTypeOf(spotifyCommitPlaylistMessage.send).returns.toEqualTypeOf<
      Promise<Result<SpotifyCommitResultDTO, AppError>>
    >();
    // @ts-expect-error 契約外の入力は送信できない。
    expectTypeOf(spotifyCommitPlaylistMessage.send).toBeCallableWith(transport, { invalid: true });
    // @ts-expect-error 呼出側で応答型を変更できない。
    expectTypeOf(spotifyCommitPlaylistMessage.send).returns.toEqualTypeOf<Promise<Result<string, AppError>>>();
  });

});
