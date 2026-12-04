import { describe, expect, it } from 'vitest';

import { translateGoLibrespotEvent } from '@/infrastructure/bgm/go-librespot-bgm-status-translator';

describe('translateGoLibrespotEvent', () => {
  it('metadata は data から nowPlaying(uri + 表記 3 フィールド)へ写像する', () => {
    const event = translateGoLibrespotEvent({
      type: 'metadata',
      data: {
        uri: 'spotify:track:0000000000000000000001',
        name: 'Song',
        album_name: 'Album',
        artist_names: ['A', 'B'],
        duration: 12345,
      },
    });
    expect(event).toEqual({
      nowPlaying: {
        trackUri: 'spotify:track:0000000000000000000001',
        trackName: 'Song',
        albumName: 'Album',
        artistNames: ['A', 'B'],
      },
    });
  });

  it('metadata の uri が欠けていても trackUri を空文字にして写像する(必須欠落を作らない)', () => {
    const event = translateGoLibrespotEvent({
      type: 'metadata',
      data: { name: 'Song', album_name: 'Album', artist_names: ['A'] },
    });
    expect(event).toEqual({
      nowPlaying: {
        trackUri: '',
        trackName: 'Song',
        albumName: 'Album',
        artistNames: ['A'],
      },
    });
  });

  it('volume は百分率へ変換する', () => {
    expect(
      translateGoLibrespotEvent({ type: 'volume', data: { value: 33, max: 64 } }),
    ).toEqual({ volumePercent: 52 });
  });

  it('未知の type / 検証失敗 / 非オブジェクトは null(無視)', () => {
    expect(translateGoLibrespotEvent({ type: 'unknown_xyz' })).toBeNull();
    expect(translateGoLibrespotEvent({ type: 'metadata', data: { name: 'x' } })).toBeNull();
    expect(translateGoLibrespotEvent('文字列')).toBeNull();
    expect(translateGoLibrespotEvent(null)).toBeNull();
  });
});

describe('外部状態の境界値', () => {
  it.each(['will_play', 'playing', 'paused', 'stopped', 'inactive'])(
    '再生イベント %s をアプリ状態に変換する', (type) => {
      const expected = type === 'paused' ? 'paused'
        : type === 'stopped' || type === 'inactive' ? 'stopped' : 'playing';
      expect(translateGoLibrespotEvent({ type })).toEqual({ playbackState: expected });
    },
  );
  it.each(['not_playing', 'active', 'seek'])(
    '表示を変更しないイベント %s を発行しない', (type) => {
      expect(translateGoLibrespotEvent({ type })).toBeNull();
    },
  );
  it('音量段階がゼロの場合は百分率をゼロにする', () => {
    expect(translateGoLibrespotEvent({ type: 'volume', data: { value: 5, max: 0 } }))
      .toEqual({ volumePercent: 0 });
  });
});
