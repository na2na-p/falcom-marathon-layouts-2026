import type { CSSProperties, ReactElement } from 'react';

import { palette } from '@/bundle/dashboard/lib/theme';

// 「処理中」表示用の共通スピナー。
// 関心: Button / AckBanner / 任意の loading 表示が単一の見た目で揃うようにする。
// CSS keyframes は外部 stylesheet を持ち込まない方針 (theme.ts と同じ) に合わせ、
// 同コンポーネント内で <style> をそのまま emit する。複数描画されても keyframes が
// 同名・同内容のため挙動は変わらない (ブラウザ実装上の無害な重複)。
const SPIN_KEYFRAMES =
  `@keyframes dashboard-spinner-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`;

type SpinnerProps = {
  readonly size?: number | undefined;
  readonly color?: string | undefined;
  readonly testId?: string | undefined;
  readonly ariaLabel?: string | undefined;
};

export const Spinner = ({
  size = 14,
  color,
  testId,
  ariaLabel,
}: SpinnerProps): ReactElement => {
  const borderColor = color ?? palette.textSecondary;
  const dotStyle: CSSProperties = {
    display: 'inline-block',
    width: `${size}px`,
    height: `${size}px`,
    border: `2px solid ${borderColor}`,
    borderRightColor: 'transparent',
    borderRadius: '50%',
    animation: 'dashboard-spinner-spin 0.8s linear infinite',
    boxSizing: 'border-box',
    flex: '0 0 auto',
  };
  return (
    <>
      <style>{SPIN_KEYFRAMES}</style>
      <span
        data-testid={testId}
        aria-label={ariaLabel}
        role={ariaLabel === undefined ? undefined : 'status'}
        aria-hidden={ariaLabel === undefined ? true : undefined}
        style={dotStyle}
      />
    </>
  );
};
