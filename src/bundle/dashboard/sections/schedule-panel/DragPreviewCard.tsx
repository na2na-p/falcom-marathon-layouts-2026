import type { ReactElement } from 'react';

import { formatGameName } from '@/bundle/dashboard/lib/format-game-name';
import { palette, radius, spacing } from '@/bundle/dashboard/lib/theme';
import {
  dragHandleStyle,
  embedTitleStyle,
  gameIdStyle,
} from '@/bundle/dashboard/sections/schedule-panel/styles';

// ── DragOverlay 内に描画する preview カード ─────────────────────────

// DragOverlay に必要な最小情報。entry を丸ごと渡さないのは preview の責務 (title 表示) に
// 不要なフィールドが乗ると DragOverlay 再描画時の参照比較が無駄に外れるため。
export type DragPreviewData =
  | { readonly kind: 'schedule'; readonly gameId: string; readonly title: string | undefined; readonly category: string | undefined }
  | { readonly kind: 'backup'; readonly gameId: string; readonly title: string; readonly category: string | undefined };

export const DragPreviewCard = ({
  preview,
  debugMode,
}: {
  readonly preview: DragPreviewData;
  readonly debugMode: boolean;
}): ReactElement => {
  // schedule (実線) と backup (破線) で来歴を視覚的に保つ。border のみで判別し色は両方
  // accentPrimary に揃えることで「ドラッグ中であること」を一目で伝える。
  const borderStyle =
    preview.kind === 'backup' ? `1px dashed ${palette.accentPrimary}` : `1px solid ${palette.accentPrimary}`;
  const titleText = preview.title === undefined
    ? '(タイトル未取得)'
    : formatGameName(preview.title, preview.category);
  return (
    <div data-testid="schedule-drag-overlay" style={{
      display: 'flex',
      alignItems: 'center',
      gap: spacing.sm,
      background: palette.bg2,
      border: borderStyle,
      borderRadius: radius.inner,
      padding: `${spacing.xs} ${spacing.sm}`,
      boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)',
      cursor: 'grabbing',
      // overlay は portal 配下で width を継承しないため、見やすい固定下限を与える。
      minWidth: '320px',
    }}>
      <span style={dragHandleStyle}>⠿</span>
      {debugMode && <span style={gameIdStyle}>{preview.gameId}</span>}
      <span style={embedTitleStyle}>
        {titleText}
      </span>
    </div>
  );
};
