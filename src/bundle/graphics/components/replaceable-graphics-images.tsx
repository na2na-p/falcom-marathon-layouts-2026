import { Mic2, UserRound } from 'lucide-react';
import type { CSSProperties, ReactElement } from 'react';
import { useState } from 'react';

import type { GraphicsAssetsDTO } from '@/application/graphics-display-settings-read-contract';
import type { DesignRect } from '@/bundle/graphics/lib/design-coordinate-placement';
import { DESIGN_PALETTE } from '@/bundle/graphics/lib/design-palette';
import { imageRectStyle } from '@/bundle/graphics/lib/fit-image-to-rect';

const AssetImageAttempt = ({
  alt,
  fallback,
  src,
  style,
  testId,
}: {
  readonly alt: string;
  readonly fallback: ReactElement;
  readonly src: string | undefined;
  readonly style: CSSProperties;
  readonly testId?: string | undefined;
}): ReactElement => {
  const [failedUrl, setFailedUrl] = useState<string | undefined>(undefined);
  const failed = src !== undefined && failedUrl === src;
  if (failed) return fallback;
  return (
    <img
      alt={alt}
      data-testid={testId}
      src={src}
      style={style}
      onError={() => {
        setFailedUrl(src);
      }}
    />
  );
};

const AssetImage = (props: {
  readonly alt: string;
  readonly fallback: ReactElement;
  readonly src: string | undefined;
  readonly style: CSSProperties;
  readonly testId?: string | undefined;
}): ReactElement =>
  props.src === undefined ? props.fallback : <AssetImageAttempt key={props.src} {...props} />;

const NeutralLogo = ({ rect, testId }: { readonly rect: DesignRect; readonly testId?: string | undefined }): ReactElement => (
  <div
    role="img"
    aria-label="イベントロゴ"
    data-testid={testId}
    style={{ ...imageRectStyle(rect), display: 'grid', placeItems: 'center', border: `4px solid ${DESIGN_PALETTE.black}`, borderRadius: 30 }}
  />
);

export const EventLogo = ({
  rect,
  graphicsAssets,
  testId,
}: {
  readonly rect: DesignRect;
  readonly graphicsAssets?: GraphicsAssetsDTO | undefined;
  readonly testId?: string;
}): ReactElement => (
  <AssetImage
    alt="イベントロゴ"
    src={graphicsAssets?.eventLogoUrl}
    style={imageRectStyle(rect)}
    testId={testId}
    fallback={<NeutralLogo rect={rect} testId={testId} />}
  />
);

export const RoleIcon = ({
  rect,
  role,
  graphicsAssets,
  testId,
}: {
  readonly rect: DesignRect;
  readonly role: 'runner' | 'commentator';
  readonly graphicsAssets?: GraphicsAssetsDTO | undefined;
  readonly testId?: string;
}): ReactElement => (
  <AssetImage
    alt=""
    src={role === 'runner' ? graphicsAssets?.runnerIconUrl : graphicsAssets?.commentatorIconUrl}
    style={imageRectStyle(rect)}
    testId={testId}
    fallback={
      <div
        data-testid={testId}
        style={{ ...imageRectStyle(rect), display: 'grid', placeItems: 'center' }}
      >
        {role === 'runner' ? <UserRound size="55%" strokeWidth={2} /> : <Mic2 size="55%" strokeWidth={2} />}
      </div>
    }
  />
);
