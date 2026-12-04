import type { ReactElement, ReactNode } from 'react';

import {
  palette,
  radius,
  typography,
} from '@/bundle/dashboard/lib/theme';

// ステータス badge (低彩度 bg + 高コントラスト text)。
// 進行ステータス (未開始 / 計測中 / 一時停止 / 停止) を視覚的に区別する用途で使う。

export type BadgeProps = {
  readonly tone: 'neutral' | 'success' | 'warning' | 'destructive' | 'info';
  readonly children: ReactNode;
  readonly testId?: string;
};

const toneStyle = (
  tone: BadgeProps['tone'],
): { readonly background: string; readonly color: string } => {
  if (tone === 'success') {
    return {
      background: palette.badge.successBg,
      color: palette.badge.successFg,
    };
  }
  if (tone === 'warning') {
    return {
      background: palette.badge.warningBg,
      color: palette.badge.warningFg,
    };
  }
  if (tone === 'destructive') {
    return {
      background: palette.badge.destructiveBg,
      color: palette.badge.destructiveFg,
    };
  }
  if (tone === 'info') {
    return {
      background: palette.badge.infoBg,
      color: palette.badge.infoFg,
    };
  }
  return {
    background: palette.badge.neutralBg,
    color: palette.badge.neutralFg,
  };
};

export const Badge = ({ tone, children, testId }: BadgeProps): ReactElement => (
  <span
    data-testid={testId}
    style={{
      ...toneStyle(tone),
      ...typography.badge,
      fontFamily: typography.fontFamilyMono,
      padding: '4px 8px',
      borderRadius: radius.pill,
      display: 'inline-flex',
      alignItems: 'center',
      lineHeight: 1.4,
      letterSpacing: '0.02em',
    }}
  >
    {children}
  </span>
);
