import type { ReplicantValues } from '@/application/replicant-access-contract';

import activeRunSchema from '@/../schemas/activeRun.json';
import bgmBarFrameOnlySchema from '@/../schemas/bgmBarFrameOnly.json';
import bgmPlaybackModesSchema from '@/../schemas/bgmPlaybackModes.json';
import bgmStatusSchema from '@/../schemas/bgmStatus.json';
import bgmTrackReasonsSchema from '@/../schemas/bgmTrackReasons.json';
import currentGameIdSchema from '@/../schemas/currentGameId.json';
import gameCatalogSchema from '@/../schemas/gameCatalog.json';
import infoBarSettingsSchema from '@/../schemas/infoBarSettings.json';
import layoutDisplaySettingsSchema from '@/../schemas/layoutDisplaySettings.json';
import liveScheduleSchema from '@/../schemas/liveSchedule.json';
import performerAccountDisplaySchema from '@/../schemas/performerAccountDisplay.json';
import qrCodesSchema from '@/../schemas/qrCodes.json';
import runScheduleViewSchema from '@/../schemas/runScheduleView.json';
import scheduleEndingSchema from '@/../schemas/scheduleEnding.json';
import sentryClientConfigSchema from '@/../schemas/sentryClientConfig.json';
import spotifyLinkSchema from '@/../schemas/spotifyLink.json';
import timerDisplaySchema from '@/../schemas/timerDisplay.json';
import waitingScheduleViewSchema from '@/../schemas/waitingScheduleView.json';

export const replicantSchemaDefaults: ReplicantValues = {
  activeRun: activeRunSchema.default,
  bgmBarFrameOnly: bgmBarFrameOnlySchema.default,
  bgmPlaybackModes: bgmPlaybackModesSchema.default,
  bgmStatus: { ...bgmStatusSchema.default, playbackState: 'stopped' },
  bgmTrackReasons: bgmTrackReasonsSchema.default,
  currentGameId: currentGameIdSchema.default,
  gameCatalog: gameCatalogSchema.default,
  infoBarSettings: { ...infoBarSettingsSchema.default, displayMode: 'parallel' },
  layoutDisplaySettings: layoutDisplaySettingsSchema.default,
  liveSchedule: liveScheduleSchema.default,
  performerAccountDisplay: performerAccountDisplaySchema.default,
  qrCodes: qrCodesSchema.default,
  runScheduleView: runScheduleViewSchema.default,
  scheduleEnding: scheduleEndingSchema.default,
  sentryClientConfig: sentryClientConfigSchema.default,
  spotifyLink: spotifyLinkSchema.default,
  timerDisplay: { ...timerDisplaySchema.default, status: 'notStarted' },
  waitingScheduleView: waitingScheduleViewSchema.default,
  graphicsAssets: {},
};
