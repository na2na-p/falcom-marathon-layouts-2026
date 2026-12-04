import type { ReactElement } from 'react';

import { Button } from '@/bundle/dashboard/components/Button';
import { palette, radius, spacing, typography } from '@/bundle/dashboard/lib/theme';

export const PendingCommitBar = ({
  pendingCount,
  descriptions,
  onApply,
  onDiscard,
  applyInFlight,
  canDiscard = true,
  canApply = true,
  blockedReason,
}: {
  readonly pendingCount: number;
  readonly descriptions?: readonly string[];
  readonly onApply: () => void;
  readonly onDiscard: () => void;
  readonly applyInFlight: boolean;
  readonly canDiscard?: boolean;
  readonly canApply?: boolean;
  readonly blockedReason?: string | undefined;
}): ReactElement => {
  const hasPending = pendingCount > 0;
  return (
    <div
      data-testid="schedule-pending-bar"
      style={{
        display: 'flex',
        gap: spacing.sm,
        alignItems: 'center',
        flexWrap: 'wrap',
        padding: `${spacing.sm} ${spacing.md}`,
        background: hasPending ? palette.badge.warningBg : palette.bg3,
        border: `1px solid ${
          hasPending ? palette.accentWarning : palette.border
        }`,
        borderRadius: radius.inner,
      }}
    >
      <span
        data-testid="schedule-pending-count"
        style={{
          ...typography.caption,
          color: hasPending
            ? palette.badge.warningFg
            : palette.textSecondary,
          fontFamily: typography.fontFamily,
          fontWeight: 600,
        }}
      >
        {hasPending
          ? `未反映の変更: ${pendingCount} 件`
          : '未反映の変更はありません'}
      </span>
      {hasPending && descriptions !== undefined && (
        <ol data-testid="schedule-pending-descriptions" style={{ margin: 0, width: '100%', paddingLeft: spacing.lg }}>
          {descriptions.map((description, index) => (
            <li key={`${index}-${description}`} style={{ ...typography.caption, color: palette.textSecondary }}>
              {description}
            </li>
          ))}
        </ol>
      )}
      <div style={{ display: 'flex', gap: spacing.xs, marginLeft: 'auto' }}>
        <Button
          tone="success"
          size="sm"
          testId="schedule-apply"
          onClick={onApply}
          disabled={!hasPending || !canApply}
          loading={applyInFlight}
        >
          配信に反映する{hasPending ? ` (${pendingCount} 件)` : ''}
        </Button>
        <Button
          tone="ghost"
          size="sm"
          testId="schedule-discard"
          onClick={onDiscard}
          disabled={!hasPending || applyInFlight || !canDiscard}
        >
          変更を取り消す
        </Button>
      </div>
      {hasPending && (
        <span
          data-testid="schedule-pending-discard-note"
          style={{ ...typography.caption, color: palette.textSecondary }}
        >
          変更を取り消しても、すでに配信に反映した変更は元に戻りません。
        </span>
      )}
      {blockedReason !== undefined && (
        <span
          data-testid="schedule-pending-blocked-reason"
          style={{ ...typography.caption, color: palette.badge.warningFg }}
        >
          {blockedReason}
        </span>
      )}
    </div>
  );
};
