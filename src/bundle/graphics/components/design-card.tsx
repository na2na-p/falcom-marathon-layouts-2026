import type { ReactElement, ReactNode } from 'react';
import { useId } from 'react';

import type { DesignRect } from '@/bundle/graphics/lib/design-coordinate-placement';
import { designRectStyle } from '@/bundle/graphics/lib/design-coordinate-placement';
import { DESIGN_PALETTE } from '@/bundle/graphics/lib/design-palette';

// filter ではなく box-shadow にするのは、
// filter がカードごとに GPU の合成レイヤーを作り、OBS のブラウザソース(CEF)でハードウェアアクセラレーション時の
// 黒いちらつきを招きやすいため。カードは角丸の矩形なので box-shadow で同じ形の影になる。
// ぼかし量は drop-shadow の 10px が標準偏差、box-shadow のぼかし半径はその 2 倍に相当するため 20px にする。
const CARD_SHADOW = 'rgba(0, 0, 0, 0.3) 3.536px 3.536px 20px';

// 文字のクリップ領域などで角丸量を二重管理しないため、半径を共有する。
export const DESIGN_CARD_DEFAULT_RADIUS_PX = 30;

export const DesignCard = ({
  rect,
  children,
  radius = DESIGN_CARD_DEFAULT_RADIUS_PX,
  strokeWidth = 4,
  testId,
}: {
  readonly rect: DesignRect;
  readonly children?: ReactNode;
  readonly radius?: number;
  readonly strokeWidth?: number;
  readonly testId?: string;
}): ReactElement => {
  const clipId = useId().replaceAll(':', '');

  return (
    <div
      data-testid={testId}
      style={{ ...designRectStyle(rect), borderRadius: radius, boxShadow: CARD_SHADOW }}
    >
      <svg
        aria-hidden
        viewBox={`0 0 ${rect.width} ${rect.height}`}
        preserveAspectRatio="none"
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          overflow: 'hidden',
          pointerEvents: 'none',
        }}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={0} y={0} width={rect.width} height={rect.height} rx={radius} />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          <rect
            x={0}
            y={0}
            width={rect.width}
            height={rect.height}
            rx={radius}
            fill={DESIGN_PALETTE.cardCyan}
            stroke={DESIGN_PALETTE.black}
            strokeWidth={strokeWidth * 2}
          />
        </g>
      </svg>
      {children}
    </div>
  );
};
