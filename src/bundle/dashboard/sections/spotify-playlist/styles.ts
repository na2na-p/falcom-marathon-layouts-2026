import type { CSSProperties } from 'react';

import {
  palette,
  radius,
  spacing,
  typography,
} from '@/bundle/dashboard/lib/theme';

// プレイリスト領域の共通スタイル。色・間隔は既存トークンのみを使い、px は 4 の倍数に揃える。

// 曲数が多くても panel 内で俯瞰できるよう、ul 自体に max-height + overflow-y を持たせる。
export const scrollableListStyle: CSSProperties = {
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: spacing.xs,
  maxHeight: '320px',
  overflowY: 'auto',
};

export const rowStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: spacing.xs,
  backgroundColor: palette.bg2,
  border: `1px solid ${palette.border}`,
  borderRadius: radius.inner,
  padding: `${spacing.xs} ${spacing.md}`,
};

export const rowHeadingStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: spacing.xs,
  flexWrap: 'wrap',
  lineHeight: 1,
};

export const rowActionsStyle: CSSProperties = {
  display: 'flex',
  gap: spacing.xs,
  marginLeft: 'auto',
};

export const dragHandleStyle: CSSProperties = {
  background: 'transparent',
  border: 'none',
  color: palette.textMuted,
  cursor: 'grab',
  fontSize: '12px',
  padding: 0,
  lineHeight: 1,
};

export const indexNumberStyle: CSSProperties = {
  width: '24px',
  textAlign: 'right',
  color: palette.textMuted,
  fontFamily: typography.fontFamilyMono,
  ...typography.caption,
  lineHeight: 1,
};

// 曲名は行の主役。長い曲名は 1 行 ellipsis + tooltip で全文を読めるようにする。
export const trackNameStyle: CSSProperties = {
  fontSize: '12px',
  fontWeight: 600,
  color: palette.textPrimary,
  fontFamily: typography.fontFamily,
  lineHeight: 1,
  flex: '1 1 0',
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};

export const trackMetaStyle: CSSProperties = {
  display: 'flex',
  gap: spacing.sm,
  flexWrap: 'wrap',
  paddingLeft: spacing.sm,
  lineHeight: 1,
};

export const reasonRowStyle: CSSProperties = {
  display: 'flex',
  gap: spacing.xs,
  paddingLeft: spacing.sm,
};

export const reasonInputStyle: CSSProperties = {
  ...typography.caption,
  color: palette.textPrimary,
  fontFamily: typography.fontFamily,
  background: palette.bg3,
  border: `1px solid ${palette.border}`,
  borderRadius: radius.inner,
  padding: `${spacing.xs} ${spacing.sm}`,
  flex: '1 1 auto',
  minWidth: 0,
};

export const metaCellStyle: CSSProperties = {
  ...typography.caption,
  color: palette.textSecondary,
  fontFamily: typography.fontFamily,
  lineHeight: 1,
};

export const captionStyle: CSSProperties = {
  ...typography.caption,
  color: palette.textMuted,
  fontFamily: typography.fontFamily,
  margin: 0,
};

// 案内枠の中に置くリンク。枠の文字色を継いだうえで下線でリンクだと分かるようにする。
export const authorizeLinkStyle: CSSProperties = {
  color: 'inherit',
  textDecoration: 'underline',
  fontWeight: 600,
};

export const noticeStyle = (tone: 'warning' | 'info'): CSSProperties => ({
  ...typography.caption,
  fontFamily: typography.fontFamily,
  background:
    tone === 'warning' ? palette.badge.warningBg : palette.badge.infoBg,
  color: tone === 'warning' ? palette.badge.warningFg : palette.badge.infoFg,
  borderRadius: radius.inner,
  padding: `${spacing.sm} ${spacing.md}`,
});
