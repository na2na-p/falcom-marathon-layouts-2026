
import type { ReactElement } from 'react';

import type { BgmApplied } from '@/application/bgm-control-contract';
import {
  bgmSetShuffleMessage,
  bgmSetRepeatMessage,
  bgmSetVolumeMessage,
  bgmPrevMessage,
  bgmNextMessage,
  bgmStopMessage,
  bgmPlayMessage,
} from '@/application/bgm-control-contract';
import { resolveBgmPlaybackModes } from '@/application/bgm-playback-mode-defaults';
import type { BgmPlaybackModesDTO, BgmStatusDTO } from '@/application/bgm-playback-read-contract';
import type { MessageTransport } from '@/application/message-operation';
import { Button } from '@/bundle/dashboard/components/Button';
import { Field } from '@/bundle/dashboard/components/Field';
import { useBgmVolume } from '@/bundle/dashboard/hooks/use-bgm-volume';
import { useBgmVolumeDelivery } from '@/bundle/dashboard/hooks/use-bgm-volume-delivery';
import { useMessageOperation } from '@/bundle/dashboard/hooks/use-send-message';
import {
  NextTrackIcon,
  PauseIcon,
  PlayIcon,
  PrevTrackIcon,
} from '@/bundle/dashboard/lib/icons';
import {
  palette,
  radius,
  spacing,
  typography,
} from '@/bundle/dashboard/lib/theme';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

const VOLUME_DEBOUNCE_MS = 150;

export const BgmPlaybackControls = ({ sendMessage, bgmStatus, bgmPlaybackModes, onOperation, beginOperation }: {
  readonly sendMessage: MessageTransport;
  readonly bgmStatus: BgmStatusDTO | undefined;
  readonly bgmPlaybackModes: BgmPlaybackModesDTO | undefined;
  readonly beginOperation: () => (operation: Promise<Result<BgmApplied, AppError>>) => void;
  readonly onOperation: (operation: Promise<Result<BgmApplied, AppError>>) => void;
}): ReactElement => {
  const play = useMessageOperation(sendMessage, bgmPlayMessage);
  const stop = useMessageOperation(sendMessage, bgmStopMessage);
  const next = useMessageOperation(sendMessage, bgmNextMessage);
  const prev = useMessageOperation(sendMessage, bgmPrevMessage);
  const volume = useMessageOperation(sendMessage, bgmSetVolumeMessage);
  const repeat = useMessageOperation(sendMessage, bgmSetRepeatMessage);
  const shuffle = useMessageOperation(sendMessage, bgmSetShuffleMessage);
  const sendVolume = volume.send;
  const deliverVolume = useBgmVolumeDelivery(
    (volumePercent) => sendVolume({ volumePercent }), beginOperation,
  );

  const {
    value: volumeValue,
    setValue: setVolumeValue,
    beginDrag,
    endDrag,
  } = useBgmVolume({
    externalVolume: bgmStatus?.volumePercent,
    onCommit: deliverVolume,
    debounceMs: VOLUME_DEBOUNCE_MS,
  });

  const configured = bgmStatus?.configured ?? false;
  const connected = bgmStatus?.connected ?? false;
  const playbackState = bgmStatus?.playbackState ?? 'stopped';
  const nowPlaying = bgmStatus?.nowPlaying ?? null;
  const isPlaying = playbackState === 'playing';

  const toggleLabel = isPlaying ? '一時停止する' : '再生する';

  const triggerPlay = (): void => {
    onOperation(play.send(undefined));
  };
  const triggerStop = (): void => {
    onOperation(stop.send(undefined));
  };
  const triggerNext = (): void => {
    onOperation(next.send(undefined));
  };
  const triggerPrev = (): void => {
    onOperation(prev.send(undefined));
  };
  return (
    <>
      {!configured ? (
        <div
          data-testid="bgm-unconfigured"
          style={{
            ...typography.caption,
            color: palette.textMuted,
            fontFamily: typography.fontFamily,
          }}
        >
          BGM は未設定です。利用する場合は管理担当に設定を依頼してください。
        </div>
      ) : (
        <>
          {!connected && (
            <div
              data-testid="bgm-disconnected"
              style={{
                ...typography.caption,
                background: palette.badge.warningBg,
                color: palette.badge.warningFg,
                borderRadius: radius.inner,
                padding: `${spacing.sm} ${spacing.md}`,
                fontFamily: typography.fontFamily,
              }}
            >
              プレイヤーに接続できていません
            </div>
          )}
          <div style={{ display: 'flex', gap: spacing.sm, flexWrap: 'wrap' }}>
            <Button
              tone="ghost"
              size="lg"
              testId="bgm-prev"
              disabled={!isPlaying}
              loading={prev.inFlight}
              onClick={triggerPrev}
              aria-label="前の曲へ"
              title="前の曲へ"
            >
              <PrevTrackIcon testId="bgm-prev-icon" />
            </Button>
            <Button
              tone="primary"
              size="lg"
              testId="bgm-toggle"
              loading={play.inFlight || stop.inFlight}
              onClick={isPlaying ? triggerStop : triggerPlay}
              aria-label={toggleLabel}
              title={toggleLabel}
            >
              {isPlaying ? (
                <PauseIcon testId="bgm-toggle-icon-pause" />
              ) : (
                <PlayIcon testId="bgm-toggle-icon-play" />
              )}
            </Button>
            <Button
              tone="ghost"
              size="lg"
              testId="bgm-next"
              disabled={!isPlaying}
              loading={next.inFlight}
              onClick={triggerNext}
              aria-label="次の曲へ"
              title="次の曲へ"
            >
              <NextTrackIcon testId="bgm-next-icon" />
            </Button>
          </div>
          <Field label="音量" hint="0〜100">
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={volumeValue}
              data-testid="bgm-volume"
              onPointerDown={beginDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onChange={(e) => {
                setVolumeValue(Number(e.target.value));
              }}
              style={{ width: '100%', accentColor: palette.accentPrimary }}
            />
          </Field>
          {nowPlaying !== null && (
            <div
              data-testid="bgm-now-playing"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: spacing.xs,
                background: palette.bg3,
                border: `1px solid ${palette.border}`,
                borderRadius: radius.inner,
                padding: spacing.md,
                fontFamily: typography.fontFamily,
              }}
            >
              <span style={{ ...typography.body, color: palette.textPrimary }}>
                {nowPlaying.trackName}
              </span>
              <span
                style={{ ...typography.caption, color: palette.textSecondary }}
              >
                {nowPlaying.artistNames.join('、')}
              </span>
              <span style={{ ...typography.caption, color: palette.textMuted }}>
                {nowPlaying.albumName}
              </span>
            </div>
          )}
        </>
      )}
      {([
        {
          key: 'repeat',
          label: 'ループ再生',
          control: repeat,
          checked: resolveBgmPlaybackModes(bgmPlaybackModes).repeat,
        },
        {
          key: 'shuffle',
          label: 'シャッフル再生',
          control: shuffle,
          checked: resolveBgmPlaybackModes(bgmPlaybackModes).shuffle,
        },
      ] as const).map(({ key, label, control, checked }) => (
        <div
          key={key}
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
            }}
          >
            <input
              type="checkbox"
              checked={checked}
              disabled={!configured || control.inFlight}
              onChange={(event) => {
                onOperation(control.send({ enabled: event.target.checked }));
              }}
              style={{
                accentColor: palette.accentPrimary,
                width: '16px',
                height: '16px',
              }}
            />
            {label}
          </label>
          {key === 'repeat' && (
            <span style={{ ...typography.caption, color: palette.textMuted }}>
              オフにすると最後の曲の後に再生が停止します。
            </span>
          )}
        </div>
      ))}
    </>
  );
};
