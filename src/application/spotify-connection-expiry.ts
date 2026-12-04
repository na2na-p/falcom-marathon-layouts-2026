const REFRESH_TOKEN_LIFETIME_MONTHS = 6;

// 認可時刻からリフレッシュトークンの失効目安を求める。解釈できない時刻は空文字へ倒す。
// 月末日の繰り上がり(8/31 + 6 か月)は Date.UTC の正規化に任せる(失効目安の表示に日単位の
// 厳密さは不要なため)。
export const toSpotifyConnectionExpiry = (authorizedAt: string): string => {
  const base = new Date(authorizedAt);
  if (Number.isNaN(base.getTime())) return '';
  return new Date(
    Date.UTC(
      base.getUTCFullYear(),
      base.getUTCMonth() + REFRESH_TOKEN_LIFETIME_MONTHS,
      base.getUTCDate(),
      base.getUTCHours(),
      base.getUTCMinutes(),
      base.getUTCSeconds(),
      base.getUTCMilliseconds(),
    ),
  ).toISOString();
};
