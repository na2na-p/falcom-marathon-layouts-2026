// dashboard 用 debug モード判定。URL query `?debug=1` のときのみ true。
// 用途: 配信オペレーター向け UI からは内部 gameId を完全隠蔽し、開発・障害調査時のみ
// `?debug=1` でパネルを開いて id を併記する。判定はモジュール側で安定して行えるよう、
// SSR/非ブラウザ環境では false に倒す(window 未定義時の安全側)。
export const isDebugMode = (): boolean => {
  const search = readSearchString();
  if (search === undefined) return false;
  // URLSearchParams は先頭の '?' を許容する。空文字も undefined と同義(no debug)。
  return new URLSearchParams(search).get('debug') === '1';
};

const readSearchString = (): string | undefined => {
  if (typeof window === 'undefined') return undefined;
  return window.location.search;
};
