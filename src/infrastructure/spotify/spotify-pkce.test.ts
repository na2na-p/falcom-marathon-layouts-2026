import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  buildAuthorizeUrl,
  createAuthState,
  createCodeVerifier,
  toCodeChallenge,
} from '@/infrastructure/spotify/spotify-pkce';

const base64Url = (input: Buffer): string =>
  input.toString('base64').replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

describe('PKCE パラメータ生成', () => {
  it('code_verifier は base64url の 43 文字(RFC 7636 の下限)で毎回異なる', () => {
    const first = createCodeVerifier();
    const second = createCodeVerifier();

    expect(first).toMatch(/^[A-Za-z0-9\-_]{43}$/u);
    expect(second).not.toBe(first);
  });

  it('code_challenge は verifier の SHA-256 を base64url した値(S256)', () => {
    const verifier = createCodeVerifier();

    expect(toCodeChallenge(verifier)).toBe(
      base64Url(createHash('sha256').update(verifier).digest()),
    );
  });

  it('state は base64url の 22 文字で毎回異なる', () => {
    const state = createAuthState();

    expect(state).toMatch(/^[A-Za-z0-9\-_]{22}$/u);
    expect(createAuthState()).not.toBe(state);
  });
});

describe('buildAuthorizeUrl', () => {
  it('scope 3 種・S256・state・redirect_uri を含む認可 URL を組み立てる', () => {
    const url = new URL(
      buildAuthorizeUrl({
        clientId: 'fake-client-id',
        redirectUri: 'http://127.0.0.1:9090/spotify/callback',
        state: 'fake-state',
        codeChallenge: 'fake-challenge',
      }),
    );

    expect(url.origin + url.pathname).toBe('https://accounts.spotify.com/authorize');
    expect(url.searchParams.get('client_id')).toBe('fake-client-id');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'http://127.0.0.1:9090/spotify/callback',
    );
    expect(url.searchParams.get('state')).toBe('fake-state');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe('fake-challenge');
    expect(url.searchParams.get('scope')?.split(' ')).toEqual([
      'playlist-read-private',
      'playlist-modify-public',
      'playlist-modify-private',
    ]);
  });
});
