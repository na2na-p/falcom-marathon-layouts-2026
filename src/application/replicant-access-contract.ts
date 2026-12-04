import type { bgmBarFrameOnlyRead } from '@/application/bgm-overlay-frame-contract';
import type {
  bgmPlaybackModesRead,
  bgmStatusRead,
} from '@/application/bgm-playback-read-contract';
import type { bgmTrackReasonsRead } from '@/application/bgm-track-reason-read-contract';
import type {
  graphicsAssetsRead,
  layoutDisplaySettingsRead,
  performerAccountDisplayRead,
  qrCodesRead,
} from '@/application/graphics-display-settings-read-contract';
import type { infoBarSettingsRead } from '@/application/info-bar-settings-read-contract';
import type { gameCatalogRead, scheduleEndingRead } from '@/application/master-catalog-read-contract';
import type { activeRunRead, currentGameIdRead, timerDisplayRead } from '@/application/run-observation-contract';
import type { liveScheduleRead, runScheduleViewRead } from '@/application/schedule-read-contract';
import type { sentryClientConfigRead } from '@/application/sentry-client-config-contract';
import type { spotifyLinkRead } from '@/application/spotify-link-read-contract';
import type { waitingScheduleViewRead } from '@/application/waiting-schedule-read-contract';

type ReplicantReadContract =
  | typeof bgmStatusRead
  | typeof bgmPlaybackModesRead
  | typeof bgmBarFrameOnlyRead
  | typeof bgmTrackReasonsRead
  | typeof layoutDisplaySettingsRead
  | typeof qrCodesRead
  | typeof performerAccountDisplayRead
  | typeof graphicsAssetsRead
  | typeof infoBarSettingsRead
  | typeof gameCatalogRead
  | typeof scheduleEndingRead
  | typeof activeRunRead
  | typeof timerDisplayRead
  | typeof currentGameIdRead
  | typeof liveScheduleRead
  | typeof runScheduleViewRead
  | typeof sentryClientConfigRead
  | typeof spotifyLinkRead
  | typeof waitingScheduleViewRead;

export type ReplicantValues = {
  readonly [Read in ReplicantReadContract as Read['name']]:
    Exclude<ReturnType<Read['declare']>['value'], undefined>;
};

export type ReplicantName = keyof ReplicantValues;
