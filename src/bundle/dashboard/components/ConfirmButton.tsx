import type { ReactElement, ReactNode } from 'react';

import { Button, type ButtonTone } from '@/bundle/dashboard/components/Button';

// 放送事故リスク別の 4 系統 + 互換 alias(normal=primary)。
// danger(赤=取り返し困難)/ warning(橙=要注意)/ primary(青=通常)/ success(緑=安全側)。
type ConfirmButtonTone =
  | 'normal'
  | 'primary'
  | 'danger'
  | 'warning'
  | 'success';

type ConfirmButtonProps = {
  readonly children: ReactNode;
  readonly onConfirm: () => void;
  readonly confirmMessage: string;
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly tone?: ConfirmButtonTone;
  readonly testId?: string;
  // アイコン主体ボタン用: 視覚ラベルが無いとき screen reader/ホバーツールチップで意図を伝える窓口。
  readonly ariaLabel?: string;
  readonly title?: string;
  readonly size?: 'xs' | 'sm' | 'md' | 'lg';
};

const defaultConfirm = (message: string): boolean =>
  typeof window === 'undefined' ? true : window.confirm(message);

const toneToButton = (tone: ConfirmButtonTone): ButtonTone => {
  if (tone === 'danger') return 'danger';
  if (tone === 'warning') return 'warning';
  if (tone === 'success') return 'success';
  return 'primary';
};

export const ConfirmButton = ({
  children,
  onConfirm,
  confirmMessage,
  disabled,
  loading,
  tone = 'normal',
  testId,
  ariaLabel,
  title,
  size,
}: ConfirmButtonProps): ReactElement => (
  <Button
    tone={toneToButton(tone)}
    testId={testId}
    disabled={disabled}
    loading={loading}
    aria-label={ariaLabel}
    title={title}
    size={size}
    onClick={() => {
      if (loading === true) return;
      if (defaultConfirm(confirmMessage)) onConfirm();
    }}
  >
    {children}
  </Button>
);
