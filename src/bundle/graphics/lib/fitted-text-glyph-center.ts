import {
  BROADCAST_TEXT_FIT_DEFAULT_LINE_HEIGHT_RATIO,
  BROADCAST_TEXT_FIT_TEXT_RISE_RATIO,
} from '@/bundle/graphics/lib/broadcast-text-fitting-policy';
import { broadcastTypography } from '@/bundle/graphics/lib/broadcast-typography';

type FittedTextGlyphCenterInput = {
  readonly fontSize: number;
  readonly lineHeight: number | undefined;
};

export const fittedTextGlyphCenterOffsetY = ({
  maxFontSize,
  fittedFontSize,
  centerAtMaxSize,
}: {
  readonly maxFontSize: number;
  readonly fittedFontSize: number;
  readonly centerAtMaxSize: number;
}): number => centerAtMaxSize * (1 - fittedFontSize / maxFontSize);

// FittedBroadcastText(verticallyCentered なし)が描く 1 行テキストのベースライン位置を、行ボックス
// 上端からのオフセットで返す。小文字中心・大文字中心はどちらもここから見た目の高さの半分を
// 引くだけで求まるため、非対称メトリクスの計算をこの関数に集約し重複させない。
const fittedTextBaselineY = ({
  fontSize,
  lineHeight,
}: FittedTextGlyphCenterInput): number => {
  const resolvedLineHeight =
    lineHeight ?? fontSize * BROADCAST_TEXT_FIT_DEFAULT_LINE_HEIGHT_RATIO;
  // 行ボックス内でテキストが占める (ascent + descent) 分の塊を上下中央に置いたときの、
  // その塊の上端(= FittedBroadcastText が translateY で持ち上げる前のアセント基準線)。
  const textBlockTop =
    (resolvedLineHeight -
      (broadcastTypography.glyphMetrics.ascentRatio + broadcastTypography.glyphMetrics.descentRatio) * fontSize) /
    2;
  // ベースライン位置。FittedBroadcastText が translateY(-fontSize × BROADCAST_TEXT_FIT_TEXT_RISE_RATIO) で
  // 文字を持ち上げている分だけ上にずらす。
  return (
    textBlockTop +
    broadcastTypography.glyphMetrics.ascentRatio * fontSize -
    BROADCAST_TEXT_FIT_TEXT_RISE_RATIO * fontSize
  );
};

// 小文字の見た目上の中心が行ボックス上端からどれだけの位置に来るかを返す。
//
// 行ボックスの幾何中心(lineHeight / 2)を使わない理由: Noto Sans JP はアセントが大きくディセントが
// 小さい非対称なメトリクスを持つため、ベースラインは幾何中心よりアセント側に寄り、そこから
// x-height の半分だけ引いた小文字の見た目中心は幾何中心よりさらに下にずれる。この関数はその
// ずれを実測メトリクスから導出する。
export const fittedTextLowercaseCenterY = (
  input: FittedTextGlyphCenterInput,
): number =>
  fittedTextBaselineY(input) -
  (broadcastTypography.glyphMetrics.xHeightRatio / 2) * input.fontSize;

// 大文字(cap-height)の見た目上の中心が行ボックス上端からどれだけの位置に来るかを返す。
//
// 小文字中心(fittedTextLowercaseCenterY)を使わない理由: 大文字始まりで日本語も混じる表示名は
// 文字の視覚的な重心が cap-height の中心付近にあり、x-height 基準で揃えると実際の文字より
// 高い位置にずれてしまう。
export const fittedTextCapitalCenterY = (
  input: FittedTextGlyphCenterInput,
): number =>
  fittedTextBaselineY(input) -
  (broadcastTypography.glyphMetrics.capitalHeightRatio / 2) * input.fontSize;
