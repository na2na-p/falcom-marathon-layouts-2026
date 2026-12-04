import type { CSSProperties } from 'react';

import { DashboardTypography } from '@/bundle/dashboard/lib/dashboard-typography';

// dashboard design tokens (Linear / Vercel 系 dark theme)。
// 1 箇所で色・spacing・elevation・typography を定義し、各 component / section から参照する。
// CSS-in-JS の inline style を維持し、外部 CSS は持ち込まない(bundle 既存方針との整合)。

export const palette = {
  // 3 段階背景(panel 外 → カード → inner box)。
  bg1: '#0a0a0a',
  bg2: '#171717',
  bg3: '#222222',
  bg3Hover: '#2a2a2a',
  border: '#2a2a2a',
  borderStrong: '#333333',
  // テキスト階層。
  textPrimary: '#fafafa',
  textSecondary: '#a3a3a3',
  textMuted: '#737373',
  // 強調色(accent)。
  accentPrimary: '#3b82f6',
  accentPrimaryHover: '#2563eb',
  accentDestructive: '#dc2626',
  accentDestructiveHover: '#b91c1c',
  accentSuccess: '#16a34a',
  accentSuccessHover: '#15803d',
  accentWarning: '#ea580c',
  accentWarningHover: '#c2410c',
  // ステータス badge 用 (低彩度 bg + 強コントラスト text の組み合わせ)。
  badge: {
    neutralBg: '#1f1f1f',
    neutralFg: '#a3a3a3',
    successBg: 'rgba(22, 163, 74, 0.18)',
    successFg: '#4ade80',
    warningBg: 'rgba(234, 88, 12, 0.18)',
    warningFg: '#fb923c',
    destructiveBg: 'rgba(220, 38, 38, 0.18)',
    destructiveFg: '#f87171',
    infoBg: 'rgba(59, 130, 246, 0.18)',
    infoFg: '#60a5fa',
  },
} as const satisfies Record<string, unknown>;

export const radius = {
  card: '8px',
  inner: '4px',
  pill: '1000px',
} as const satisfies Record<string, string>;

export const elevation = {
  card: '0 4px 4px rgba(0, 0, 0, 0.3)',
  none: 'none',
} as const satisfies Record<string, string>;

export const spacing = {
  xs: '4px',
  sm: '8px',
  md: '12px',
  lg: '16px',
  xl: '20px',
  xxl: '24px',
} as const satisfies Record<string, string>;

export const typography = {
  fontFamily: DashboardTypography.fontFamily,
  fontFamilyMono:
    'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
  // 主要サイズと weight。
  panelTitle: { fontSize: '16px', fontWeight: 600 },
  sectionTitle: { fontSize: '16px', fontWeight: 600 },
  caption: { fontSize: '12px', fontWeight: 400 },
  label: { fontSize: '12px', fontWeight: 500 },
  body: { fontSize: '16px', fontWeight: 400 },
  button: { fontSize: '16px', fontWeight: 500 },
  badge: { fontSize: '12px', fontWeight: 500 },
} as const satisfies Record<string, unknown>;

// focus ring を共通定義(rgba は透明度で柔らかく)。
export const focusRing: CSSProperties = {
  outline: 'none',
  boxShadow: `0 0 0 4px rgba(59, 130, 246, 0.4)`,
};
