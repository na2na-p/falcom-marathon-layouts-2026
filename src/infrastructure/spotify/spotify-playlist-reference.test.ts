import { describe, expect, it } from 'vitest';

import { parseSpotifyPlaylistReference } from '@/infrastructure/spotify/spotify-playlist-reference';

describe('parseSpotifyPlaylistReference', () => {
  it('spotify:playlist:<id> から id を取り出す', () => {
    expect(parseSpotifyPlaylistReference('spotify:playlist:0000fakePlaylistId')).toBe(
      '0000fakePlaylistId',
    );
  });

  it('プレイリストの https URL からも id を取り出す', () => {
    expect(
      parseSpotifyPlaylistReference('https://open.spotify.com/playlist/0000fakePlaylistId?si=x'),
    ).toBe('0000fakePlaylistId');
  });

  it('形式が違えば undefined を返す(トラック URI・空文字)', () => {
    expect(parseSpotifyPlaylistReference('spotify:track:0000fakeTrackId')).toBeUndefined();
    expect(parseSpotifyPlaylistReference('')).toBeUndefined();
  });
});
