import type { SpotifyAuthorizationStart } from '@/application/spotify-authorization-contract';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

export type SpotifyAuthorizationSessionPort = {
  readonly beginAuthorization: (redirectUri: string) => Promise<Result<SpotifyAuthorizationStart, AppError>>;
  readonly pendingAuthorizationState: () => string | undefined;
  readonly completeAuthorization: (code: string, state: string) => Promise<Result<void, AppError>>;
  readonly dismissAuthorization: () => void;
};

export type SpotifyAuthorizationAttempt = SpotifyAuthorizationStart & {
  readonly exchange: (code: string) => Promise<Result<void, AppError>>;
};
