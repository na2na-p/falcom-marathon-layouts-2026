import type { ReactElement } from 'react';

import { AccountPlatformIcon } from '@/bundle/graphics/components/account-platform-icon';
import type { FittedBroadcastTextProps } from '@/bundle/graphics/components/fitted-broadcast-text';
import { DesignText } from '@/bundle/graphics/components/rect-fitted-text';
import type { AccountPlatform } from '@/bundle/graphics/lib/account-platform';
import type { DesignRect } from '@/bundle/graphics/lib/design-coordinate-placement';
import { designRectStyle } from '@/bundle/graphics/lib/design-coordinate-placement';
import { imageRectStyle } from '@/bundle/graphics/lib/fit-image-to-rect';
import { fittedTextLowercaseCenterY } from '@/bundle/graphics/lib/fitted-text-glyph-center';
import type { PerformerAccountSlots } from '@/bundle/graphics/lib/performer-account';
import { performerAccountSlotStyle } from '@/bundle/graphics/lib/performer-account-slot';

const PlatformIcon = ({
  rect,
  platform,
  testId,
}: {
  readonly rect: DesignRect;
  readonly platform: AccountPlatform;
  readonly testId?: string;
}): ReactElement => (
  <AccountPlatformIcon
    platform={platform}
    style={{ ...imageRectStyle(rect), display: 'grid', placeItems: 'center' }}
    {...(testId === undefined ? {} : { testId })}
  />
);

// 枠高いっぱいのアイコンは文字より大きく見えるため、小文字の高さに合わせる。
const ICON_SIDE_RATIO = 0.7;
// アイコンとハンドルの接触を避けるため、枠高の 1 割を間隔にする。
const ICON_GAP_RATIO = 0.1;

// 可視状態を key に混ぜない理由: 入れ替わりで再マウントするとクロスフェードが成立せず、
// FittedBroadcastText の再計測によるちらつきも起きる。
//
// 行ボックスの幾何中心に揃えない理由: Noto Sans JP はアセント/ディセントが非対称なため、
// 小文字の見た目中心と段差が付く。縮小時もアイコンと揃える呼び出し元は
// preserveGlyphCenter="lowercase" を指定する。
export const PerformerAccountText = ({
  rect,
  accounts,
  fontSize,
  lineHeight,
  minFontSize,
  preserveGlyphCenter = false,
  testId,
}: {
  readonly rect: DesignRect;
  readonly accounts: PerformerAccountSlots;
  readonly fontSize: number;
  readonly lineHeight?: number;
  readonly minFontSize?: number;
  readonly preserveGlyphCenter?: FittedBroadcastTextProps['preserveGlyphCenter'];
  readonly testId?: string;
}): ReactElement => {
  const iconSide = rect.height * ICON_SIDE_RATIO;
  const gap = rect.height * ICON_GAP_RATIO;
  const reserve = iconSide + gap;

  const textRectFor = (hasIcon: boolean): DesignRect =>
    hasIcon
      ? {
          x: reserve,
          y: 0,
          // rect.height に対して
          // rect.width が極端に小さい矩形が来たときに負幅で崩れないための防御。
          width: Math.max(0, rect.width - reserve * 2),
          height: rect.height,
        }
      : { x: 0, y: 0, width: rect.width, height: rect.height };

  return (
    <div
      {...(testId === undefined ? {} : { 'data-testid': `${testId}-frame` })}
      data-account-source={accounts.visibleId}
      style={designRectStyle(rect)}
    >
      {accounts.slots.map((slot) => {
        const visible = slot.id === accounts.visibleId;
        return (
          <div
            key={slot.id}
            {...(testId === undefined
              ? {}
              : { 'data-testid': `${testId}-${slot.id}` })}
            data-account-source={slot.id}
            aria-hidden={!visible}
            style={performerAccountSlotStyle(visible)}
          >
            {slot.platform === undefined ? null : (
              <PlatformIcon
                rect={{
                  x: 0,
                  y:
                    fittedTextLowercaseCenterY({ fontSize, lineHeight }) -
                    iconSide / 2,
                  width: iconSide,
                  height: iconSide,
                }}
                platform={slot.platform}
                {...(testId === undefined
                  ? {}
                  : { testId: `${testId}-${slot.id}-platform` })}
              />
            )}
            <DesignText
              rect={textRectFor(slot.platform !== undefined)}
              text={slot.handle}
              fontSize={fontSize}
              preserveGlyphCenter={preserveGlyphCenter}
              {...(lineHeight === undefined ? {} : { lineHeight })}
              {...(minFontSize === undefined ? {} : { minFontSize })}
              {...(testId === undefined
                ? {}
                : { testId: `${testId}-${slot.id}-handle` })}
            />
          </div>
        );
      })}
    </div>
  );
};
