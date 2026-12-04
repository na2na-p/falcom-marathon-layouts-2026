export const SPOTIFY_CALLBACK_PATH = '/spotify/callback';

// dashboard の origin から redirect URI を組み立てる。Spotify は redirect URI の完全一致を要求し、
// かつ localhost 表記を受け付けないため 127.0.0.1 へ正規化する。組み立て不能な origin は undefined。
export const buildRedirectUri = (origin: string): string | undefined => {
  const parsed = parseOrigin(origin);
  if (parsed === undefined) return undefined;
  const host = parsed.hostname === 'localhost' ? '127.0.0.1' : parsed.hostname;
  const port = parsed.port === '' ? '' : `:${parsed.port}`;
  return `${parsed.protocol}//${host}${port}${SPOTIFY_CALLBACK_PATH}`;
};

// origin の分解結果(必要な 3 要素のみ)。
type ParsedOrigin = {
  readonly protocol: string;
  readonly hostname: string;
  readonly port: string;
};

// URL 構築は不正入力で throw するため、失敗を undefined へ畳む。http/https 以外は受け付けない。
const parseOrigin = (origin: string): ParsedOrigin | undefined => {
  try {
    const url = new URL(origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    return {
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port,
    };
  } catch {
    return undefined;
  }
};

