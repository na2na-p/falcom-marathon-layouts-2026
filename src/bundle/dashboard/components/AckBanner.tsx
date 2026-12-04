import type { ReactElement } from 'react';
import { useEffect } from 'react';

import { Spinner } from '@/bundle/dashboard/components/Spinner';
import type { AckState } from '@/bundle/dashboard/lib/ack-state';
import {
  palette,
  radius,
  spacing,
  typography,
} from '@/bundle/dashboard/lib/theme';
import type { AppError } from '@/domain/shared/app-error';
import { formatInternalDetail, getUserMessage } from '@/domain/shared/app-error';

// 直近の ack 状態を 1 行で表示する共通バナー。
// 配信者向けに文言を「処理中…」「反映しました」「失敗しました」と話し言葉化する。
// pending kind は Spinner + 薄文字で「処理中…」を明示し、ack 戻り後に success/error へ遷移する。
// kind ごとに左の indicator (pending は Spinner / settled は dot) で状態を識別する。
// 失敗時は内部 code/message を画面に出さず、オペレーター向け文言 (getUserMessage) を表示する。
// 内部識別子 (code + 元 message + cause) は console.error に残し、開発者が log で追えるようにする。
type AckBannerProps<TResponse> = {
  readonly state: AckState<TResponse>;
  readonly renderSuccess?: (data: TResponse) => string;
};

const containerStyle = {
  borderRadius: radius.inner,
  padding: `${spacing.sm} ${spacing.md}`,
  ...typography.caption,
  fontFamily: typography.fontFamily,
  display: 'flex',
  alignItems: 'center',
  gap: spacing.sm,
  border: `1px solid ${palette.border}`,
} as const;

const dotStyle = {
  width: '8px',
  height: '8px',
  borderRadius: '50%',
  flex: '0 0 8px',
} as const;

export const AckBanner = <TResponse,>({
  state,
  renderSuccess,
}: AckBannerProps<TResponse>): ReactElement | null => {
  const settledError: AppError | null =
    state.kind === 'settled' && !state.result.success ? state.result.error : null;

  // 開発者向けの内部 detail を console に出す。getUserMessage は画面表示専用なので
  // ここで内部 code/message/cause を log し、根本原因の追跡を可能にする。
  // settledError 参照の同値比較で、同じエラーに対する二重 log は React の effect 依存で抑止される。
  useEffect(() => {
    if (settledError === null) return;
    console.error(
      `AckBanner error: ${formatInternalDetail(settledError)}`,
      settledError.cause ?? '',
    );
  }, [settledError]);

  if (state.kind === 'idle') return null;

  if (state.kind === 'pending') {
    return (
      <div
        data-testid="ack-banner-pending"
        aria-live="polite"
        aria-busy="true"
        style={{
          ...containerStyle,
          background: palette.bg3,
          color: palette.textSecondary,
        }}
      >
        <Spinner size={12} color={palette.textSecondary} />
        <span>処理中…</span>
      </div>
    );
  }

  if (state.result.success) {
    const detail = renderSuccess?.(state.result.data) ?? '反映しました';
    return (
      <div
        data-testid="ack-banner-success"
        style={{
          ...containerStyle,
          background: palette.badge.successBg,
          color: palette.badge.successFg,
          borderColor: 'transparent',
        }}
      >
        <span
          style={{ ...dotStyle, background: palette.accentSuccess }}
          aria-hidden
        />
        <span>✓ {detail}</span>
      </div>
    );
  }

  return (
    <div
      data-testid="ack-banner-error"
      style={{
        ...containerStyle,
        background: palette.badge.destructiveBg,
        color: palette.badge.destructiveFg,
        borderColor: 'transparent',
      }}
    >
      <span
        style={{ ...dotStyle, background: palette.accentDestructive }}
        aria-hidden
      />
      <span>✗ 失敗しました: {getUserMessage(state.result.error)}</span>
    </div>
  );
};
