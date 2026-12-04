import type { CSSProperties, ReactElement } from 'react';

// dashboard 操作ボタン用の SVG アイコン token。
// 関心: speedcontrol 系運用 (rtainjapan-layouts/timekeeper 同系) で広く使われている
// ▶ start / ‖ pause / ⏪ reset / ⏹ stop / ✓ finish / ↩ undo の意味を 1 箇所で固定する。
// 文字列ラベルではなく aria-label / title で意図を渡すことで、配信現場の視認性 (アイコン主体) と
// アクセシビリティ (screen reader) の両立を狙う (rtainjapan の Timekeeper UI 参照)。

// 24x24 viewBox を共通にし、currentColor で外側の `color` を継承する。サイズはコール側で size prop で渡す。
// default 24px: 配信オペレーターのミスクリック抑止 (Material/HIG touch target 44px) を、
//   外側 Button の padding (size='lg' なら上下 12px) と合算して満たすための分担値。呼出側で個別に上書きできる。
type IconProps = {
  readonly size?: number | undefined;
  readonly testId?: string | undefined;
};

const baseStyle = (size: number): CSSProperties => ({
  width: `${size}px`,
  height: `${size}px`,
  display: 'inline-block',
  flex: '0 0 auto',
  fill: 'currentColor',
});

// ▶ 開始 / 再開。三角は右向き (再生記号と同形) で「進める」意図を共通化する。
export const PlayIcon = ({ size = 24, testId }: IconProps): ReactElement => (
  <svg
    role="img"
    data-testid={testId}
    aria-hidden="true"
    focusable="false"
    viewBox="0 0 24 24"
    style={baseStyle(size)}
  >
    <path d="M8 5v14l11-7z" />
  </svg>
);

// ‖ 一時停止。同幅 2 本のバーで一時停止と認識できる最小形にする。
export const PauseIcon = ({ size = 24, testId }: IconProps): ReactElement => (
  <svg
    role="img"
    data-testid={testId}
    aria-hidden="true"
    focusable="false"
    viewBox="0 0 24 24"
    style={baseStyle(size)}
  >
    <path d="M6 5h4v14H6zm8 0h4v14h-4z" />
  </svg>
);

// ⏭ 次の曲へ。右向き三角 + 右端の縦バーで、一般的なメディアプレイヤーの曲送りと同形にする。
// タイマー系の ▶ (PlayIcon) と誤認されないよう、縦バーを必ず伴わせる。
export const NextTrackIcon = ({
  size = 24,
  testId,
}: IconProps): ReactElement => (
  <svg
    role="img"
    data-testid={testId}
    aria-hidden="true"
    focusable="false"
    viewBox="0 0 24 24"
    style={baseStyle(size)}
  >
    <path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z" />
  </svg>
);

// ⏮ 前の曲へ。NextTrackIcon の左右鏡像(左端の縦バー + 左向き三角)で、
// 一般的なメディアプレイヤーの曲戻しと同形にする。
export const PrevTrackIcon = ({
  size = 24,
  testId,
}: IconProps): ReactElement => (
  <svg
    role="img"
    data-testid={testId}
    aria-hidden="true"
    focusable="false"
    viewBox="0 0 24 24"
    style={baseStyle(size)}
  >
    <path d="M18 18l-8.5-6L18 6v12zM8 6v12H6V6h2z" />
  </svg>
);
