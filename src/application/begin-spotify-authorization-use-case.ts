import type { SpotifyBeginAuthResultDTO } from '@/application/spotify-authorization-contract';
import { buildRedirectUri } from '@/application/spotify-authorization-redirect-uri';
import type { SpotifyAuthorizationSessionPort } from '@/application/spotify-authorization-session-port';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';

export class BeginSpotifyAuthorizationUseCase {
  constructor(private readonly session: SpotifyAuthorizationSessionPort) {}

  async execute(origin: string): Promise<Result<SpotifyBeginAuthResultDTO, AppError>> {
    const redirectUri = buildRedirectUri(origin);
    if (redirectUri === undefined) return err(appError('VALIDATION', '接続元の URL を解釈できませんでした'));
    const started = await this.session.beginAuthorization(redirectUri);
    return isErr(started) ? started : ok({ authorizeUrl: started.data.authorizeUrl });
  }
}
