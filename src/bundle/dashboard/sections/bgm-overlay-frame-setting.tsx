import type { ReactElement } from 'react';

import type { BgmApplied } from '@/application/bgm-control-contract';
import { bgmSetBarFrameOnlyMessage } from '@/application/bgm-overlay-frame-contract';
import type { BgmBarFrameOnlyDTO } from '@/application/bgm-overlay-frame-contract';
import type { MessageTransport } from '@/application/message-operation';
import { useMessageOperation } from '@/bundle/dashboard/hooks/use-send-message';
import { palette, spacing, typography } from '@/bundle/dashboard/lib/theme';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

const BAR_FRAME_ONLY_CAPTION =
  'Spotify から流せないときの代替(OBS で曲名オーバーレイを重ねる想定)。ON の間は再生状態に関わらず waiting に空の枠を出し続けます';

export const BgmOverlayFrameSetting = ({ sendMessage, bgmBarFrameOnly, onOperation }: {
  readonly sendMessage: MessageTransport;
  readonly bgmBarFrameOnly: BgmBarFrameOnlyDTO | undefined;
  readonly onOperation: (operation: Promise<Result<BgmApplied, AppError>>) => void;
}): ReactElement => {
  const frameOnly = useMessageOperation(sendMessage, bgmSetBarFrameOnlyMessage);
  const toggleFrameOnly = (enabled: boolean): void => {
    if (frameOnly.inFlight) return;
    onOperation(frameOnly.send({ enabled }));
  };
  const barFrameOnlyEnabled = bgmBarFrameOnly?.enabled ?? false;
  return (
    <div
      data-testid="bgm-bar-frame-only-field"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: spacing.xs,
        fontFamily: typography.fontFamily,
      }}
    >
      <label
        style={{
          display: 'inline-flex',
          gap: spacing.sm,
          alignItems: 'center',
          ...typography.body,
          color: palette.textPrimary,
          cursor: 'pointer',
        }}
      >
        <input
          type="checkbox"
          data-testid="bgm-bar-frame-only"
          checked={barFrameOnlyEnabled}
          onChange={(e) => {
            toggleFrameOnly(e.target.checked);
          }}
          style={{
            accentColor: palette.accentPrimary,
            width: '16px',
            height: '16px',
          }}
        />
        楽曲表記の枠だけ表示する
      </label>
      <span
        data-testid="bgm-bar-frame-only-caption"
        style={{ ...typography.caption, color: palette.textMuted }}
      >
        {BAR_FRAME_ONLY_CAPTION}
      </span>
    </div>
  );
};
