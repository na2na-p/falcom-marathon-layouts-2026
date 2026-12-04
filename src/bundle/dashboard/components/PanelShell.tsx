import type { ReactElement, ReactNode } from 'react';

import { palette, spacing, typography } from '@/bundle/dashboard/lib/theme';

// 各 dashboard panel の共通枠。
// 関心: panel iframe 1 つ分の body 内 chrome (背景 + フォント + 余白) を 1 か所に集約することのみ。
// NodeCG iframe 側に高さ自由度を任せるため min-height は持たない(Section 側余白で十分)。
type PanelShellProps = {
  readonly children: ReactNode;
};

export const PanelShell = ({ children }: PanelShellProps): ReactElement => (
  <div
    data-testid="panel-shell"
    style={{
      background: palette.bg1,
      color: palette.textPrimary,
      padding: spacing.lg,
      fontFamily: typography.fontFamily,
      lineHeight: 1.5,
      minHeight: '100%',
    }}
  >
    {children}
  </div>
);
