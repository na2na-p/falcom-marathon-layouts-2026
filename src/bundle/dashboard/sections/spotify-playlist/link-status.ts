import type { SpotifyLinkDTO } from '@/application/spotify-link-read-contract';

// spotifyLink Replicant から「画面が何を出すべきか」を導く純関数。
// 操作ガードの条件を 1 箇所に閉じ込め、一覧・編集・確定のすべてが同じ判定(usable)を参照する。

const DAY_MS = 24 * 60 * 60 * 1000;

export type SpotifyLinkStatus = {
  readonly configured: boolean;
  readonly connected: boolean;
  readonly pendingAuth: boolean;
  // 再認可までの残り日数(切り上げ)。未認可・解釈できない失効時刻は undefined。
  readonly remainingDays: number | undefined;
  // 失効時刻を過ぎている(残り 0 日以下)。
  readonly expired: boolean;
  // 一覧・編集を許可できるか。connected かつ失効前のときだけ true。
  readonly usable: boolean;
  readonly lastError: string;
};

// 失効時刻が空・解釈不能なときは undefined を返す。ここで 0 に倒すと「失効扱い」になり、
// 認可直後で expiresAt が未配信の一瞬に操作を塞いでしまうため区別する。
const toRemainingDays = (
  expiresAt: string,
  nowMs: number,
): number | undefined => {
  if (expiresAt === '') return undefined;
  const expiresMs = new Date(expiresAt).getTime();
  if (Number.isNaN(expiresMs)) return undefined;
  return Math.ceil((expiresMs - nowMs) / DAY_MS);
};

export const evaluateSpotifyLink = (params: {
  readonly link: SpotifyLinkDTO | undefined;
  readonly nowMs: number;
}): SpotifyLinkStatus => {
  const configured = params.link?.configured ?? false;
  const connected = params.link?.connected ?? false;
  const remainingDays = toRemainingDays(
    params.link?.expiresAt ?? '',
    params.nowMs,
  );
  const expired = remainingDays !== undefined && remainingDays <= 0;
  return {
    configured,
    connected,
    pendingAuth: params.link?.pendingAuth ?? false,
    remainingDays,
    expired,
    usable: configured && connected && !expired,
    lastError: params.link?.lastError ?? '',
  };
};
