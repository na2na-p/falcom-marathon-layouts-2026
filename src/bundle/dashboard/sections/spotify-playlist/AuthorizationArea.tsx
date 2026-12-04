
import type { ReactElement } from 'react';
import { useState } from 'react';

import type { SpotifyBeginAuthResultDTO } from '@/application/spotify-authorization-contract';
import { SpotifyAuthorizationLifetime } from '@/application/spotify-authorization-lifetime';
import { AckBanner } from '@/bundle/dashboard/components/AckBanner';
import { Button } from '@/bundle/dashboard/components/Button';
import type { AckState } from '@/bundle/dashboard/lib/ack-state';
import { idleAck } from '@/bundle/dashboard/lib/ack-state';
import { palette, spacing, typography } from '@/bundle/dashboard/lib/theme';
import type { SpotifyLinkStatus } from '@/bundle/dashboard/sections/spotify-playlist/link-status';
import {
  authorizeLinkStyle,
  captionStyle,
  noticeStyle,
} from '@/bundle/dashboard/sections/spotify-playlist/styles';

// Spotify 連携の認可 UI。初回接続と半年毎の再認可を dashboard 起点で完結させる。
// 未設定(client_id 不在)のときは案内だけを出し、接続を促さない(完全オプトイン)。

// 承認待ち・未接続・期限切れ・直近エラーのいずれかで認可ボタンを出す。
const needsAuthAction = (status: SpotifyLinkStatus, showPending: boolean): boolean =>
  showPending || !status.connected || status.expired || status.lastError !== '';

const authActionLabel = (
  status: SpotifyLinkStatus,
  showPending: boolean,
): string => {
  if (showPending) return 'もう一度認可する';
  if (!status.connected) return 'Spotify と接続する';
  if (status.expired) return 'Spotify を再認可する';
  return 'もう一度認可する';
};

// 「認可ページを開きました」は承認待ちエピソードに属する一時通知として扱う。
// 成功のまま残すと、接続済みへ遷移した後やキャンセルで承認待ちを閉じた後も
// 古い成功が画面に出続けるため、承認待ちが終わったら idle へ倒して伏せる。
// 送信中と失敗は承認待ちに依らず出す(認可開始の失敗を握り潰さない)。
const visibleBeginAuthState = (
  state: AckState<SpotifyBeginAuthResultDTO>,
  showPending: boolean,
): AckState<SpotifyBeginAuthResultDTO> => {
  if (showPending) return state;
  if (state.kind !== 'settled') return state;
  return state.result.success ? idleAck() : state;
};

const connectionLabel = (status: SpotifyLinkStatus): string => {
  if (status.expired) return '認可の期限が切れています（再認可が必要です）';
  if (status.remainingDays === undefined) return '接続済み';
  return `接続済み（再認可まで残り ${status.remainingDays} 日）`;
};

export const AuthorizationArea = ({
  status,
  beginAuthState,
  beginAuthInFlight,
  blockedAuthorizeUrl,
  onBeginAuth,
}: {
  readonly status: SpotifyLinkStatus;
  readonly beginAuthState: AckState<SpotifyBeginAuthResultDTO>;
  readonly beginAuthInFlight: boolean;
  // ポップアップを開けなかったときの認可 URL。null は「開けた or まだ開始していない」。
  readonly blockedAuthorizeUrl: string | null;
  readonly onBeginAuth: () => void;
}): ReactElement => {
  // 承認待ち表示のキャンセルは表示上のリセットに限る(承認待ち自体は extension 側が 5 分で解除する)。
  // 認可をやり直したときは再び承認待ちを見せる必要があるため、開始と同時に伏せを解く。
  const [pendingDismissed, setPendingDismissed] = useState(false);
  const showPending = status.pendingAuth && !pendingDismissed;

  const handleBeginAuth = (): void => {
    setPendingDismissed(false);
    onBeginAuth();
  };

  if (!status.configured) {
    return (
      <p data-testid="spotify-unconfigured" style={captionStyle}>
        Spotify 連携は未設定です。利用する場合は管理担当に設定を依頼してください。
      </p>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: spacing.sm }}>
      {showPending ? (
        <div data-testid="spotify-pending-auth" style={noticeStyle('info')}>
          {`承認待ちです。開いたページで Spotify の許可を完了してください（${SpotifyAuthorizationLifetime.minutes} 分で自動解除されます）`}
        </div>
      ) : (
        <div
          data-testid="spotify-connection"
          style={{
            ...typography.caption,
            fontFamily: typography.fontFamily,
            color: status.connected && !status.expired
              ? palette.textSecondary
              : palette.badge.warningFg,
          }}
        >
          {status.connected ? connectionLabel(status) : 'Spotify と接続していません'}
        </div>
      )}
      {showPending && blockedAuthorizeUrl !== null && (
        <div data-testid="spotify-authorize-fallback" style={noticeStyle('info')}>
          認可ページを自動で開けませんでした（ポップアップがブロックされている可能性があります）。
          <a
            data-testid="spotify-authorize-link"
            href={blockedAuthorizeUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={authorizeLinkStyle}
          >
            こちらから認可ページを開く
          </a>
        </div>
      )}
      {status.lastError !== '' && (
        <div data-testid="spotify-last-error" style={noticeStyle('warning')}>
          連携でエラーが発生しました: {status.lastError}
        </div>
      )}
      <div style={{ display: 'flex', gap: spacing.sm, flexWrap: 'wrap' }}>
        {needsAuthAction(status, showPending) && (
          <Button
            tone="primary"
            size="sm"
            testId="spotify-connect"
            loading={beginAuthInFlight}
            onClick={handleBeginAuth}
          >
            {authActionLabel(status, showPending)}
          </Button>
        )}
        {showPending && (
          <Button
            tone="ghost"
            size="sm"
            testId="spotify-pending-cancel"
            onClick={() => {
              setPendingDismissed(true);
            }}
          >
            キャンセル
          </Button>
        )}
      </div>
      <AckBanner
        state={visibleBeginAuthState(beginAuthState, showPending)}
        renderSuccess={() => '認可ページを開きました'}
      />
    </div>
  );
};
