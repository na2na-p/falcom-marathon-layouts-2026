// 3 画面 (waiting / single / race) 共通の背景グラデーション token。
// 背景はミント緑 (#cdffd8) から淡青 (#94b9ff) への水平グラデーションとする。
// ブランドテーマ差替時に 1 箇所で改修できるよう、色値と gradient 文字列をここへ集約する。
const SCREEN_BACKGROUND_COLOR = {
  gradientLeft: '#cdffd8',
  gradientRight: '#94b9ff',
} as const satisfies Record<string, string>;

export const SCREEN_BACKGROUND_GRADIENT = `linear-gradient(90deg, ${SCREEN_BACKGROUND_COLOR.gradientLeft} 0%, ${SCREEN_BACKGROUND_COLOR.gradientRight} 100%)`;
