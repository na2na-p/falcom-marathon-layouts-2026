import type { ReactElement, ReactNode } from 'react';

import {
  elevation,
  palette,
  radius,
  spacing,
  typography,
} from '@/bundle/dashboard/lib/theme';

// dashboard の各 panel 直下に置く Card 風コンテナ。
// 関心: 「タイトル + 説明 + 子ノード」の見出し付きカード表示と階層感の付与のみ。
// 内部の inner box は <SubArea> もしくは各 section 側の box (bg-3) で行い、Section 自身は外殻 (bg-2)。
type SectionProps = {
  readonly title: string;
  readonly subtitle?: string;
  readonly children: ReactNode;
  readonly testId?: string;
};

export const Section = ({
  title,
  subtitle,
  children,
  testId,
}: SectionProps): ReactElement => (
  <section
    data-testid={testId}
    style={{
      background: palette.bg2,
      color: palette.textPrimary,
      border: `1px solid ${palette.border}`,
      borderRadius: radius.card,
      padding: spacing.xl,
      marginBottom: spacing.lg,
      boxShadow: elevation.card,
      display: 'flex',
      flexDirection: 'column',
      gap: spacing.md,
    }}
  >
    <header style={{ display: 'flex', flexDirection: 'column', gap: spacing.xs }}>
      <h2
        style={{
          margin: 0,
          ...typography.panelTitle,
          fontFamily: typography.fontFamily,
          letterSpacing: '0.01em',
        }}
      >
        {title}
      </h2>
      {subtitle !== undefined && (
        <p
          style={{
            margin: 0,
            ...typography.caption,
            color: palette.textSecondary,
          }}
        >
          {subtitle}
        </p>
      )}
    </header>
    {children}
  </section>
);

// section 内部の更に細かい区切り (SubArea)。bg-3 の inner box として表示する。
// 関心: 「タイトル + 中身」の入れ子表現のみ。AckBanner や form は children へ。
type SubAreaProps = {
  readonly title?: string;
  readonly children: ReactNode;
  readonly testId?: string;
};

export const SubArea = ({ title, children, testId }: SubAreaProps): ReactElement => (
  <div
    data-testid={testId}
    style={{
      background: palette.bg3,
      border: `1px solid ${palette.border}`,
      borderRadius: radius.inner,
      padding: spacing.md,
      display: 'flex',
      flexDirection: 'column',
      gap: spacing.sm,
    }}
  >
    {title !== undefined && (
      <h3
        style={{
          margin: 0,
          ...typography.sectionTitle,
          fontFamily: typography.fontFamily,
          color: palette.textPrimary,
        }}
      >
        {title}
      </h3>
    )}
    {children}
  </div>
);
