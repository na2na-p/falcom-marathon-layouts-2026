import type { SpotifyAuthorizationStart } from '@/application/spotify-authorization-contract';
import { SpotifyAuthorizationLifetime } from '@/application/spotify-authorization-lifetime';
import type { SpotifyAuthorizationAttempt } from '@/application/spotify-authorization-session-port';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';

type PendingAuthorization = {
  readonly attempt: SpotifyAuthorizationAttempt;
  readonly expiresAtMs: number;
  readonly exchanging: boolean;
};

type SpotifyAuthorizationSessionDeps = {
  readonly createAttempt: (redirectUri: string) => SpotifyAuthorizationAttempt;
  readonly nowMs: () => number;
  readonly onPendingChange: (pending: boolean) => void;
};

export const createSpotifyAuthorizationSession = (deps: SpotifyAuthorizationSessionDeps): {
  readonly begin: (redirectUri: string) => Promise<Result<SpotifyAuthorizationStart, AppError>>;
  readonly pendingState: () => string | undefined;
  readonly complete: (code: string, state: string) => Promise<Result<void, AppError>>;
  readonly dismiss: () => void;
  readonly [Symbol.dispose]: () => void;
} => {
  // eslint-disable-next-line functional/prefer-immutable-types -- 認可の寿命に必要な可変セルは外部へ公開しない
  const pending: { current: PendingAuthorization | undefined } = { current: undefined };
  // eslint-disable-next-line functional/prefer-immutable-types -- 解除するタイマーの参照をセッション内部で保持する
  const timer: { current: ReturnType<typeof setTimeout> | undefined } = { current: undefined };
  const clear = (): void => {
    if (timer.current !== undefined) clearTimeout(timer.current);
    // eslint-disable-next-line functional/immutable-data -- 認可試行の寿命はこのセルだけで保持する
    timer.current = undefined;
    // eslint-disable-next-line functional/immutable-data -- 再利用できる認可情報を残さない
    pending.current = undefined;
    deps.onPendingChange(false);
  };
  const readPending = (): PendingAuthorization | undefined => {
    if (pending.current !== undefined && deps.nowMs() >= pending.current.expiresAtMs) clear();
    return pending.current;
  };
  return {
    begin: (redirectUri): Promise<Result<SpotifyAuthorizationStart, AppError>> => {
      const credentials = deps.createAttempt(redirectUri);
      const attempt: PendingAuthorization = {
        attempt: credentials, expiresAtMs: deps.nowMs() + SpotifyAuthorizationLifetime.milliseconds,
        exchanging: false,
      };
      if (timer.current !== undefined) clearTimeout(timer.current);
      // eslint-disable-next-line functional/immutable-data -- 最新の認可試行だけを有効にする
      pending.current = attempt;
      // eslint-disable-next-line functional/immutable-data -- 停止時と完了時にも解除する
      timer.current = setTimeout(clear, SpotifyAuthorizationLifetime.milliseconds);
      deps.onPendingChange(true);
      return Promise.resolve(ok({ state: credentials.state, authorizeUrl: credentials.authorizeUrl }));
    },
    pendingState: (): string | undefined => {
      const attempt = readPending();
      return attempt?.exchanging === false ? attempt.attempt.state : undefined;
    },
    complete: (code, state): Promise<Result<void, AppError>> => {
      const attempt = readPending();
      if (attempt?.attempt.state !== state || attempt.exchanging) {
        return Promise.resolve(err(appError('VALIDATION', 'Spotify の認可応答を照合できませんでした')));
      }
      const exchanging = { ...attempt, exchanging: true };
      // eslint-disable-next-line functional/immutable-data -- 交換中の state は再利用できない
      pending.current = exchanging;
      return attempt.attempt.exchange(code).finally(() => {
        if (pending.current === exchanging) clear();
      });
    },
    dismiss: (): void => { deps.onPendingChange(false); },
    [Symbol.dispose]: clear,
  };
};
