import type { ReactElement } from 'react';

import { Button } from '@/bundle/dashboard/components/Button';
import {
  palette,
  radius,
  spacing,
  typography,
} from '@/bundle/dashboard/lib/theme';

// 未確定変更の確定/破棄バー(進行パネル PendingCommitBar と同流儀)。
// 曲一覧の編集は「プレビュー → 確定」で、Spotify 側へ送るのは本バーの [確定する] 押下時のみ。

export const PlaylistPendingBar = ({
  hasChange,
  summary,
  onCommit,
  onDiscard,
  commitInFlight,
}: {
  readonly hasChange: boolean;
  readonly summary: string;
  readonly onCommit: () => void;
  readonly onDiscard: () => void;
  readonly commitInFlight: boolean;
}): ReactElement => (
  <div
    data-testid="playlist-pending-bar"
    style={{
      display: 'flex',
      gap: spacing.sm,
      alignItems: 'center',
      flexWrap: 'wrap',
      padding: `${spacing.sm} ${spacing.md}`,
      background: hasChange ? palette.badge.warningBg : palette.bg3,
      border: `1px solid ${hasChange ? palette.accentWarning : palette.border}`,
      borderRadius: radius.inner,
    }}
  >
    <span
      data-testid="playlist-pending-summary"
      style={{
        ...typography.caption,
        color: hasChange ? palette.badge.warningFg : palette.textSecondary,
        fontFamily: typography.fontFamily,
        fontWeight: 600,
      }}
    >
      {hasChange ? `未確定の変更あり: ${summary}` : '未確定の変更はありません'}
    </span>
    <div style={{ display: 'flex', gap: spacing.xs, marginLeft: 'auto' }}>
      <Button
        tone="success"
        size="sm"
        testId="playlist-commit"
        onClick={onCommit}
        disabled={!hasChange}
        loading={commitInFlight}
      >
        確定する
      </Button>
      <Button
        tone="ghost"
        size="sm"
        testId="playlist-discard"
        onClick={onDiscard}
        disabled={!hasChange || commitInFlight}
      >
        破棄する
      </Button>
    </div>
  </div>
);
