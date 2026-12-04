import type { ReactElement } from 'react';
import { useCallback, useState } from 'react';

import type { BgmApplied } from '@/application/bgm-control-contract';
import type { BgmBarFrameOnlyDTO } from '@/application/bgm-overlay-frame-contract';
import type { BgmPlaybackModesDTO, BgmStatusDTO } from '@/application/bgm-playback-read-contract';
import type { MessageTransport } from '@/application/message-operation';
import { AckBanner } from '@/bundle/dashboard/components/AckBanner';
import { Section } from '@/bundle/dashboard/components/Section';
import type { AckState } from '@/bundle/dashboard/lib/ack-state';
import { idleAck, pendingAck, settledAck } from '@/bundle/dashboard/lib/ack-state';
import { BgmOverlayFrameSetting } from '@/bundle/dashboard/sections/bgm-overlay-frame-setting';
import { BgmPlaybackControls } from '@/bundle/dashboard/sections/bgm-playback-controls';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

type BgmControlSectionProps = {
  readonly sendMessage: MessageTransport;
  readonly bgmStatus: BgmStatusDTO | undefined;
  readonly bgmPlaybackModes: BgmPlaybackModesDTO | undefined;
  readonly bgmBarFrameOnly: BgmBarFrameOnlyDTO | undefined;
};

type BgmPanelFeedback = {
  readonly owner: symbol;
  readonly acknowledgement: AckState<BgmApplied>;
};

export const BgmControlSection = ({
  sendMessage, bgmStatus, bgmPlaybackModes, bgmBarFrameOnly,
}: BgmControlSectionProps): ReactElement => {
  const [feedback, setFeedback] = useState<BgmPanelFeedback | undefined>();
  const beginOperation = useCallback(() => {
    const owner = Symbol();
    setFeedback({ owner, acknowledgement: pendingAck() });
    return (operation: Promise<Result<BgmApplied, AppError>>): void => {
      void operation.then((result) => {
        setFeedback((current) => current?.owner === owner
          ? { owner, acknowledgement: settledAck(result) }
          : current);
      });
    };
  }, []);
  const onOperation = (operation: Promise<Result<BgmApplied, AppError>>): void => {
    beginOperation()(operation);
  };
  return (
    <Section testId="section-bgm" title="BGM 操作" subtitle="待機画面 BGM の再生・音量を操作する">
      <BgmPlaybackControls sendMessage={sendMessage} bgmStatus={bgmStatus}
        bgmPlaybackModes={bgmPlaybackModes} onOperation={onOperation} beginOperation={beginOperation} />
      <BgmOverlayFrameSetting sendMessage={sendMessage} bgmBarFrameOnly={bgmBarFrameOnly}
        onOperation={onOperation} />
      <AckBanner state={feedback?.acknowledgement ?? idleAck<BgmApplied>()} />
    </Section>
  );
};
