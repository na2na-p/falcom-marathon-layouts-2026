import type { CSSProperties } from 'react';

import { palette, spacing, typography } from '@/bundle/dashboard/lib/theme';

// row が縦に大きく伸びるのを抑えつつ 22 件超のスクロールを快適にするため、
// ul 自体に max-height + overflow-y を持たせる (current 行 sticky の scroll 親も兼ねる)。
export const scrollableListStyle: CSSProperties = {
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: spacing.xs,
  maxHeight: '60vh',
  overflowY: 'auto',
};

// panel width=8 (full) 前提の左右 2 ペイン (transferlist 風)。Schedule と Backup pool を
// 同じ高さで並べ、min-width:0 で flex 子の overflow scroll を許容する。
export const transferlistStyle: CSSProperties = {
  display: 'flex',
  gap: spacing.md,
  alignItems: 'stretch',
  flexWrap: 'wrap',
};

export const transferlistColumnStyle: CSSProperties = {
  flex: '1 1 320px',
  minWidth: 0,
  display: 'flex',
  flexDirection: 'column',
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
  width: '16px',
  textAlign: 'right',
  color: palette.textMuted,
  fontFamily: typography.fontFamilyMono,
  ...typography.caption,
  lineHeight: 1,
};

export const gameIdStyle: CSSProperties = {
  ...typography.caption,
  fontFamily: typography.fontFamilyMono,
  color: palette.textPrimary,
  fontWeight: 600,
  minWidth: '80px',
  lineHeight: 1,
};

// Discord embed 風 row の 1 段目 (heading)。タイトルを主役とし、状態バッジは右端へ寄せる。
// flexWrap を有効にして長いタイトル + バッジが 1 行に収まらないときの折返しを許容する
// (タイトル自体は ellipsis で 1 行に切ったうえで hover で全文を読めるようにする)。
export const embedHeadingStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: spacing.xs,
  flexWrap: 'wrap',
  lineHeight: 1,
};

// 状態バッジ群を heading 行右端へ寄せる。marginLeft:auto で flex 残余を吸収する。
export const headingBadgesStyle: CSSProperties = {
  display: 'flex',
  gap: spacing.xs,
  marginLeft: 'auto',
};

// 補助情報は heading より一段下げて grouping する。視認性のためインデントを少し付ける。
export const embedMetaStyle: CSSProperties = {
  display: 'flex',
  gap: spacing.sm,
  flexWrap: 'wrap',
  paddingLeft: spacing.sm,
  lineHeight: 1,
};

// アクションボタンは meta よりさらに下段。配信オペレーターが押す要素を補助情報の文字密度から
// 切り離すことで誤クリックを減らす。
export const embedActionsStyle: CSSProperties = {
  display: 'flex',
  gap: spacing.xs,
  flexWrap: 'wrap',
  paddingLeft: spacing.sm,
};

// heading 内のタイトル span。embed 1 段目の主役。長すぎたら 1 行 ellipsis + tooltip で全文。
// fontWeight を上げて補助情報との視認差を強める。row 縦サイズを詰めるため caption と同寸 12px を採用し、
// 通常表示でも 22 件超の長尺リストが画面内で俯瞰できるようにする。
export const embedTitleStyle: CSSProperties = {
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

export const metaCellStyle: CSSProperties = {
  ...typography.caption,
  color: palette.textSecondary,
  fontFamily: typography.fontFamilyMono,
  whiteSpace: 'nowrap',
  lineHeight: 1,
};
