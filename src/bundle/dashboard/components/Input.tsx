import type {
  CSSProperties,
  FocusEvent,
  InputHTMLAttributes,
  ReactElement,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import { useState } from 'react';

import {
  focusRing,
  palette,
  radius,
  spacing,
  typography,
} from '@/bundle/dashboard/lib/theme';

// 共通フォーム部品 (input / select / textarea)。
// 関心: 配色 + focus state の統一のみ。label / hint は Field component が担う。
// 呼出側で width / minWidth を上書きする場面が多いため style prop はマージして許可する。

const fieldBaseStyle: CSSProperties = {
  background: palette.bg3,
  color: palette.textPrimary,
  border: `1px solid ${palette.border}`,
  borderRadius: radius.inner,
  padding: `${spacing.sm} ${spacing.md}`,
  ...typography.body,
  fontFamily: typography.fontFamily,
  lineHeight: 1.4,
  transition: 'border-color 120ms ease, box-shadow 120ms ease',
};

type InputProps = {
  readonly testId?: string;
} & InputHTMLAttributes<HTMLInputElement>;

export const Input = ({
  testId,
  onFocus,
  onBlur,
  style,
  ...rest
}: InputProps): ReactElement => {
  const [focused, setFocused] = useState(false);
  const handleFocus = (event: FocusEvent<HTMLInputElement>): void => {
    setFocused(true);
    onFocus?.(event);
  };
  const handleBlur = (event: FocusEvent<HTMLInputElement>): void => {
    setFocused(false);
    onBlur?.(event);
  };
  return (
    <input
      data-testid={testId}
      onFocus={handleFocus}
      onBlur={handleBlur}
      style={{
        ...fieldBaseStyle,
        ...(focused ? focusRing : {}),
        ...style,
      }}
      {...rest}
    />
  );
};

type SelectProps = {
  readonly testId?: string;
} & SelectHTMLAttributes<HTMLSelectElement>;

export const Select = ({
  testId,
  onFocus,
  onBlur,
  style,
  children,
  ...rest
}: SelectProps): ReactElement => {
  const [focused, setFocused] = useState(false);
  const handleFocus = (event: FocusEvent<HTMLSelectElement>): void => {
    setFocused(true);
    onFocus?.(event);
  };
  const handleBlur = (event: FocusEvent<HTMLSelectElement>): void => {
    setFocused(false);
    onBlur?.(event);
  };
  return (
    <select
      data-testid={testId}
      onFocus={handleFocus}
      onBlur={handleBlur}
      style={{
        ...fieldBaseStyle,
        ...(focused ? focusRing : {}),
        ...style,
      }}
      {...rest}
    >
      {children}
    </select>
  );
};

type TextareaProps = {
  readonly testId?: string;
} & TextareaHTMLAttributes<HTMLTextAreaElement>;

export const Textarea = ({
  testId,
  onFocus,
  onBlur,
  style,
  ...rest
}: TextareaProps): ReactElement => {
  const [focused, setFocused] = useState(false);
  const handleFocus = (event: FocusEvent<HTMLTextAreaElement>): void => {
    setFocused(true);
    onFocus?.(event);
  };
  const handleBlur = (event: FocusEvent<HTMLTextAreaElement>): void => {
    setFocused(false);
    onBlur?.(event);
  };
  return (
    <textarea
      data-testid={testId}
      onFocus={handleFocus}
      onBlur={handleBlur}
      style={{
        ...fieldBaseStyle,
        resize: 'vertical',
        fontFamily: typography.fontFamily,
        ...(focused ? focusRing : {}),
        ...style,
      }}
      {...rest}
    />
  );
};
