import { describe, expect, it } from 'vitest';

import { toSpotifyConnectionExpiry } from '@/application/spotify-connection-expiry';

describe('toSpotifyConnectionExpiry', () => {
  it('認可時刻の 6 か月後を返す(リフレッシュトークンの寿命)', () => {
    expect(toSpotifyConnectionExpiry('2026-07-25T12:00:00.000Z')).toBe(
      '2027-01-25T12:00:00.000Z',
    );
  });

  it('年をまたぐ場合も繰り上がる', () => {
    expect(toSpotifyConnectionExpiry('2026-11-30T00:00:00.000Z')).toBe(
      '2027-05-30T00:00:00.000Z',
    );
  });

  it('解釈できない時刻は空文字にする', () => {
    expect(toSpotifyConnectionExpiry('')).toBe('');
    expect(toSpotifyConnectionExpiry('不明')).toBe('');
  });
});
