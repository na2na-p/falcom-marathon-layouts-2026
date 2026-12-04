import type {
  ButtonHTMLAttributes,
  CSSProperties,
  FocusEvent,
  MouseEvent,
  ReactElement,
  ReactNode,
} from 'react';
import { useState } from 'react';

import { Spinner } from '@/bundle/dashboard/components/Spinner';
import {
  focusRing,
  palette,
  radius,
  spacing,
  typography,
} from '@/bundle/dashboard/lib/theme';

// 共通ボタン。配信現場の「放送事故リスク度」を色でも伝えるため tone を 4 系統に分ける:
//   primary(青) = 通常操作 / secondary(青枠) = primary の副次表現 / default は primary の旧名 alias
//   warning(橙) = 進行に影響しうる注意操作(バックアップ差込・末尾追加 等)
//   danger(赤) = 取り返し困難な危険操作(進行スキップ・最初に戻す 等) / destructive は danger の旧名 alias
//   success(緑) = 復元方向・確定方向の安全操作(適用・スキップ取消 等)
//   ghost = 強調を持たない補助操作。
// confirm 必須の操作は ConfirmButton を別途利用する(Button 自体は確認を含めない)。
// loading prop: loading=true は disabled として扱い、
// Spinner + 「処理中…」 ラベルへ差し替える(配信者の連打誘発を防ぐ)。
export type ButtonTone =
  | 'default'
  | 'primary'
  | 'secondary'
  | 'destructive'
  | 'danger'
  | 'warning'
  | 'success'
  | 'ghost';

type ButtonProps = {
  readonly children: ReactNode;
  readonly tone?: ButtonTone | undefined;
  readonly testId?: string | undefined;
  readonly size?: 'xs' | 'sm' | 'md' | 'lg' | undefined;
  readonly fullWidth?: boolean | undefined;
  readonly loading?: boolean | undefined;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'style'>;

// padding は size token で分岐する。lg は配信オペレーターのミスクリック抑止用に大きく取り、
// アイコン (icons.tsx の default 24px) と合算して Material/HIG touch target 44px を満たす。
// xs は schedule-panel の row 内アクション専用。row の縦圧縮は heading/meta の text 段 (font/行間)
// で行い、ボタン自体は配信中に押し損ねないよう minHeight 32px の hit-area を確保する (baseStyle 側)。
// font は panel 密度に合わせた 12px、上下 padding は最小の 4px に留める。誤クリックリスクは
// 「危険操作は ConfirmButton 経由で confirm を挟む」既存契約で吸収する。
const buttonPadding = (size: 'xs' | 'sm' | 'md' | 'lg'): string => {
  if (size === 'xs') return `${spacing.xs} ${spacing.sm}`;
  if (size === 'sm') return `4px ${spacing.sm}`;
  if (size === 'lg') return `${spacing.md} ${spacing.lg}`;
  return `${spacing.sm} ${spacing.md}`;
};

const baseStyle = (size: 'xs' | 'sm' | 'md' | 'lg'): CSSProperties => ({
  border: '1px solid transparent',
  borderRadius: radius.inner,
  padding: buttonPadding(size),
  ...typography.button,
  ...(size === 'xs' ? { fontSize: '12px', minHeight: '32px' } : {}),
  fontFamily: typography.fontFamily,
  lineHeight: 1.2,
  cursor: 'pointer',
  transition:
    'background-color 120ms ease, border-color 120ms ease, color 120ms ease',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: spacing.xs,
});

// 旧名(default/destructive)は新名(primary/danger)へ正規化する。tone を 1 か所で集約することで、
// 既存呼出元(timer/race/master 等)を破壊せず schedule panel のリスク別 4 色対応を追加できる。
type NormalizedTone =
  | 'primary'
  | 'secondary'
  | 'danger'
  | 'warning'
  | 'success'
  | 'ghost';

const normalizeTone = (tone: ButtonTone): NormalizedTone => {
  if (tone === 'default') return 'primary';
  if (tone === 'destructive') return 'danger';
  return tone;
};

const toneIdle = (tone: ButtonTone): CSSProperties => {
  const normalized = normalizeTone(tone);
  if (normalized === 'primary') {
    return {
      background: palette.accentPrimary,
      color: '#ffffff',
      borderColor: palette.accentPrimary,
    };
  }
  if (normalized === 'secondary') {
    return {
      background: 'transparent',
      color: palette.accentPrimary,
      borderColor: palette.accentPrimary,
    };
  }
  if (normalized === 'danger') {
    return {
      background: palette.accentDestructive,
      color: '#ffffff',
      borderColor: palette.accentDestructive,
    };
  }
  if (normalized === 'warning') {
    return {
      background: palette.accentWarning,
      color: '#ffffff',
      borderColor: palette.accentWarning,
    };
  }
  if (normalized === 'success') {
    return {
      background: palette.accentSuccess,
      color: '#ffffff',
      borderColor: palette.accentSuccess,
    };
  }
  return {
    background: 'transparent',
    color: palette.textPrimary,
    borderColor: 'transparent',
  };
};

const toneHover = (tone: ButtonTone): CSSProperties => {
  const normalized = normalizeTone(tone);
  if (normalized === 'primary') {
    return {
      background: palette.accentPrimaryHover,
      borderColor: palette.accentPrimaryHover,
    };
  }
  if (normalized === 'secondary') {
    return {
      background: 'rgba(59, 130, 246, 0.12)',
    };
  }
  if (normalized === 'danger') {
    return {
      background: palette.accentDestructiveHover,
      borderColor: palette.accentDestructiveHover,
    };
  }
  if (normalized === 'warning') {
    return {
      background: palette.accentWarningHover,
      borderColor: palette.accentWarningHover,
    };
  }
  if (normalized === 'success') {
    return {
      background: palette.accentSuccessHover,
      borderColor: palette.accentSuccessHover,
    };
  }
  return {
    background: palette.bg3,
  };
};

// Spinner の色は tone の foreground に揃える(背景持ち系=白、枠線系=accentPrimary)。
const spinnerColorForTone = (tone: ButtonTone): string => {
  const normalized = normalizeTone(tone);
  if (
    normalized === 'primary' ||
    normalized === 'danger' ||
    normalized === 'warning' ||
    normalized === 'success'
  ) {
    return '#ffffff';
  }
  return palette.accentPrimary;
};

export const Button = ({
  children,
  tone = 'default',
  testId,
  size = 'md',
  fullWidth,
  loading,
  disabled,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  onClick,
  ...rest
}: ButtonProps): ReactElement => {
  // hover / focus 状態を boolean で扱い、inline style に反映する。CSS sheet を持ち込まないための妥協。
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);

  // loading は disabled の上位概念として扱う (見た目は disabled 相当 + ラベル差し替え)。
  const isLoading = loading === true;
  const isInactive = isLoading || disabled === true;

  const computed: CSSProperties = {
    ...baseStyle(size),
    ...toneIdle(tone),
    ...(hovered && !isInactive ? toneHover(tone) : {}),
    ...(focused && !isInactive ? focusRing : {}),
    ...(fullWidth === true ? { width: '100%' } : {}),
    ...(isInactive ? { cursor: 'not-allowed', opacity: 0.45 } : {}),
  };

  const handleEnter = (event: MouseEvent<HTMLButtonElement>): void => {
    setHovered(true);
    onMouseEnter?.(event);
  };
  const handleLeave = (event: MouseEvent<HTMLButtonElement>): void => {
    setHovered(false);
    onMouseLeave?.(event);
  };
  const handleFocus = (event: FocusEvent<HTMLButtonElement>): void => {
    setFocused(true);
    onFocus?.(event);
  };
  const handleBlur = (event: FocusEvent<HTMLButtonElement>): void => {
    setFocused(false);
    onBlur?.(event);
  };
  // disabled 属性で多くは弾けるが、ConfirmButton 経由などで onClick が呼ばれうるため
  // loading でも click を握り潰す (連打抑止の最終防壁)。
  const handleClick = (event: MouseEvent<HTMLButtonElement>): void => {
    if (isLoading) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };

  return (
    <button
      type="button"
      data-testid={testId}
      data-loading={isLoading ? 'true' : undefined}
      aria-busy={isLoading || undefined}
      disabled={isInactive}
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onClick={handleClick}
      style={computed}
      {...rest}
    >
      {isLoading ? (
        <>
          <Spinner size={12} color={spinnerColorForTone(tone)} />
          <span>処理中…</span>
        </>
      ) : (
        children
      )}
    </button>
  );
};
