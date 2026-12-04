import type { CSSProperties, ReactElement, ReactNode } from 'react';

import { palette, spacing, typography } from '@/bundle/dashboard/lib/theme';

// フォーム 1 項目分の label + hint + control 縦並びレイアウト。
// 関心: 共通スペーシングと文字色階層 (label/hint/muted) のみ。control 本体は children で差し込む。

type FieldProps = {
  readonly label: string;
  readonly hint?: string;
  readonly children: ReactNode;
  readonly style?: CSSProperties;
};

export const Field = ({ label, hint, children, style }: FieldProps): ReactElement => (
  <label
    style={{
      display: 'flex',
      flexDirection: 'column',
      gap: spacing.xs,
      color: palette.textSecondary,
      ...typography.label,
      fontFamily: typography.fontFamily,
      ...style,
    }}
  >
    <span style={{ color: palette.textPrimary }}>{label}</span>
    {hint !== undefined && (
      <span
        style={{
          ...typography.caption,
          color: palette.textMuted,
        }}
      >
        {hint}
      </span>
    )}
    {children}
  </label>
);
