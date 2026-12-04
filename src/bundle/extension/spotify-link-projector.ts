import { toSpotifyConnectionExpiry } from '@/application/spotify-connection-expiry';
import type { SpotifyConnectionStatusDto } from '@/application/spotify-connection-status';
import type { SpotifyLinkDTO } from '@/application/spotify-link-read-contract';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

// schemas/spotifyLink.json の default と一致(未設定リセット・初期状態の合成元)。
const SPOTIFY_LINK_DEFAULT = {
  configured: false,
  connected: false,
  authorizedAt: '',
  expiresAt: '',
  pendingAuth: false,
  lastError: '',
} as const satisfies SpotifyLinkDTO;

type SpotifyLinkProjectorLogger = {
  readonly warn: (message: string) => void;
};

type SpotifyLinkProjectorDeps = ErrorReportingDeps & {
  readonly spotifyLinkReplicant: ReplicantValueStore<SpotifyLinkDTO>;
  readonly logger?: SpotifyLinkProjectorLogger;
};

export type SpotifyLinkProjector = {
  // 未設定(SPOTIFY_CLIENT_ID 不在)の起動時書き戻し: schema default へ強制リセットする。
  readonly reset: () => void;
  // 設定済みの起動時書き戻し: 永続トークンの有無から接続状態を復元する(再起動後の維持)。
  readonly restore: (status: SpotifyConnectionStatusDto) => void;
  // 承認待ちの開始/解除。
  readonly setPendingAuth: (pending: boolean) => void;
  // 認可完了(接続確立)。
  readonly markAuthorized: (authorizedAt: string) => void;
  // 接続状態は認可失敗だけでは失効させない。
  readonly markAuthorizationFailed: (message: string) => void;
  // 恒久失敗(リフレッシュトークン失効)。未接続へ倒す。
  readonly markPermanentFailure: (message: string) => void;
};

// 状態から新規の完全なオブジェクトを合成する(参照は毎回変わる)。
const buildDto = (state: SpotifyLinkDTO): SpotifyLinkDTO => ({
  configured: state.configured,
  connected: state.connected,
  authorizedAt: state.authorizedAt,
  expiresAt: state.expiresAt,
  pendingAuth: state.pendingAuth,
  lastError: state.lastError,
});

export const createSpotifyLinkProjector = (
  deps: SpotifyLinkProjectorDeps,
): SpotifyLinkProjector => {
  const stateRef: MutableRef<SpotifyLinkDTO> = {
    current: { ...SPOTIFY_LINK_DEFAULT, configured: true },
  };

  // 状態を更新し、新規の完全なオブジェクトを Replicant へ発行する。例外は logger.warn に潰す
  // (schema violation・書込例外で他機能を巻き込まない)。
  const publish = (next: SpotifyLinkDTO): void => {
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 合成元 state の更新(再代入を 1 箇所に閉じ込め)
    stateRef.current = next;
    try {
      // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant API は .value への代入で永続化する仕様(外部 SDK 境界)
      deps.spotifyLinkReplicant.value = buildDto(next);
    } catch (cause) {
      reportSafely(deps.errorReporter, cause, 'spotify-link-projector');
      const message = cause instanceof Error ? cause.message : String(cause);
      deps.logger?.warn(`spotify-link-projector: 射影中に想定外例外 ${message}`);
    }
  };

  return {
    reset: (): void => {
      publish({ ...SPOTIFY_LINK_DEFAULT });
    },
    restore: (status): void => {
      publish({ ...SPOTIFY_LINK_DEFAULT, configured: true, ...status, pendingAuth: stateRef.current.pendingAuth });
    },
    setPendingAuth: (pending): void => {
      publish({ ...stateRef.current, pendingAuth: pending });
    },
    markAuthorized: (authorizedAt): void => {
      publish({
        ...stateRef.current,
        connected: true,
        authorizedAt,
        expiresAt: toSpotifyConnectionExpiry(authorizedAt),
        lastError: '',
      });
    },
    markAuthorizationFailed: (message): void => {
      publish({ ...stateRef.current, lastError: message });
    },
    markPermanentFailure: (message): void => {
      publish({
        ...stateRef.current,
        connected: false,
        lastError: message,
      });
    },
  };
};
