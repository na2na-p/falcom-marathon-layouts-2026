import type { SpotifyAuthorizationSessionPort } from '@/application/spotify-authorization-session-port';
import { isErr } from '@/domain/shared/result';

type SpotifyAuthorizationCallback = {
  readonly state: string | undefined;
  readonly error: string | undefined;
  readonly code: string | undefined;
};

export class CompleteSpotifyAuthorizationUseCase {
  constructor(private readonly deps: {
    readonly session: SpotifyAuthorizationSessionPort;
    readonly markAuthorizationFailed: (message: string) => void;
    readonly warn: (message: string) => void;
  }) {}

  execute(input: SpotifyAuthorizationCallback): boolean | Promise<boolean> {
    const pendingState = this.deps.session.pendingAuthorizationState();
    if (pendingState === undefined || input.state === undefined || input.state !== pendingState) {
      this.deps.warn('spotify: 進行中の認可と一致しないコールバックを無視しました');
      return false;
    }
    if (input.error !== undefined) {
      this.deps.session.dismissAuthorization();
      this.deps.markAuthorizationFailed(
        'Spotify の認可が完了しませんでした。ダッシュボードから再試行してください。',
      );
      this.deps.warn(`spotify: 認可が拒否されました(${input.error})`);
      return false;
    }
    if (input.code === undefined) {
      this.deps.session.dismissAuthorization();
      this.deps.markAuthorizationFailed('Spotify の認可応答が不正でした。ダッシュボードから再試行してください。');
      return false;
    }
    return this.deps.session.completeAuthorization(input.code, input.state).then((completed) => {
      if (isErr(completed)) {
        this.deps.markAuthorizationFailed('Spotify の接続に失敗しました。ダッシュボードから再試行してください。');
        this.deps.warn(`spotify: 認可の完了に失敗しました ${completed.error.code} ${completed.error.message}`);
        return false;
      }
      return true;
    });
  }
}
