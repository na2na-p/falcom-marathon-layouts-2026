// Authorization Code + PKCE(S256)の生成部と認可 URL 組み立て。
// client secret を持たない公開クライアント方式のため、認可要求と交換要求を verifier で結び付ける。

import { createHash, randomBytes } from 'node:crypto';

// 一覧・追加・並べ替え・削除・検索の全操作がこの 3 つで成立する。これ以上要求しない。
const SPOTIFY_SCOPES = [
  'playlist-read-private',
  'playlist-modify-public',
  'playlist-modify-private',
] as const satisfies readonly string[];

const SPOTIFY_AUTHORIZE_ENDPOINT =
  'https://accounts.spotify.com/authorize';
export const SPOTIFY_TOKEN_ENDPOINT = 'https://accounts.spotify.com/api/token';

// base64url(RFC 7636 の code_verifier / code_challenge で必須の符号化)。
const toBase64Url = (bytes: Uint8Array): string =>
  Buffer.from(bytes)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

// code_verifier: 43..128 文字。32 バイト乱数の base64url = 43 文字で下限を満たす。
export const createCodeVerifier = (): string => toBase64Url(randomBytes(32));

// code_challenge: S256 = base64url(sha256(verifier))。plain は使わない(盗聴時に無防備なため)。
export const toCodeChallenge = (verifier: string): string =>
  toBase64Url(createHash('sha256').update(verifier).digest());

// CSRF 対策の state。コールバックの照合にのみ使う。
export const createAuthState = (): string => toBase64Url(randomBytes(16));

// 認可 URL。scope は 3 つ固定、code_challenge_method は S256 固定。
export const buildAuthorizeUrl = (params: {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly codeChallenge: string;
}): string => {
  const query = new URLSearchParams({
    client_id: params.clientId,
    response_type: 'code',
    redirect_uri: params.redirectUri,
    state: params.state,
    scope: SPOTIFY_SCOPES.join(' '),
    code_challenge_method: 'S256',
    code_challenge: params.codeChallenge,
  });
  return `${SPOTIFY_AUTHORIZE_ENDPOINT}?${query.toString()}`;
};
