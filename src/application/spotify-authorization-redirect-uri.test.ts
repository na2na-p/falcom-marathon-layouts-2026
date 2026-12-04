import { describe, expect, it } from 'vitest';

import { buildRedirectUri } from '@/application/spotify-authorization-redirect-uri';

describe('buildRedirectUri', () => {
  it('localhost は 127.0.0.1 へ正規化する(Spotify は localhost 表記を受け付けない)', () => {
    expect(buildRedirectUri('http://localhost:9090')).toBe(
      'http://127.0.0.1:9090/spotify/callback',
    );
  });

  it('ホスト名・ポート・https はそのまま保持する', () => {
    expect(buildRedirectUri('http://192.168.10.5:9090')).toBe(
      'http://192.168.10.5:9090/spotify/callback',
    );
    expect(buildRedirectUri('https://layouts.example.test')).toBe(
      'https://layouts.example.test/spotify/callback',
    );
  });

  it('URL として解釈できない / http(s) 以外は undefined を返す', () => {
    expect(buildRedirectUri('not a url')).toBeUndefined();
    expect(buildRedirectUri('ftp://example.test')).toBeUndefined();
    expect(buildRedirectUri('')).toBeUndefined();
  });
});
