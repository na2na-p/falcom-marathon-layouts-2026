import type { ReactElement } from 'react';

import { bgmBarFrameOnlyRead } from '@/application/bgm-overlay-frame-contract';
import { bgmStatusRead } from '@/application/bgm-playback-read-contract';
import { bgmTrackReasonsRead } from '@/application/bgm-track-reason-read-contract';
import {
  graphicsAssetsRead,
  layoutDisplaySettingsRead,
  qrCodesRead,
} from '@/application/graphics-display-settings-read-contract';
import { infoBarSettingsRead } from '@/application/info-bar-settings-read-contract';
import { gameCatalogRead, scheduleEndingRead } from '@/application/master-catalog-read-contract';
import { resolveWaitingEndingStart } from '@/application/resolve-waiting-ending-start';
import { waitingScheduleViewRead } from '@/application/waiting-schedule-read-contract';
import { useNow } from '@/bundle/graphics/hooks/use-now';
import { useReplicant } from '@/bundle/graphics/hooks/use-replicant';
import { startBgmAudio } from '@/bundle/graphics/lib/bgm-audio';
import { declareReplicant } from '@/bundle/graphics/lib/declare-replicant';
import { mountScreen } from '@/bundle/graphics/lib/mount-screen';
import { WaitingScreen } from '@/bundle/graphics/screens/waiting-screen';

// 待機 entry。aspect クエリは待機画面が取り込み範囲を持たないため対象外。
// graphics は表示のみで Replicant への書込・extension への message 送信は行わない。
// QR コード URL は dashboard で設定された値を購読する(空文字は描画なし)。
const scheduleEndingReplicant = scheduleEndingRead.declare(declareReplicant);
const waitingScheduleViewReplicant = waitingScheduleViewRead.declare(declareReplicant);
const gameCatalogReplicant = gameCatalogRead.declare(declareReplicant);
const layoutDisplaySettingsReplicant =
  layoutDisplaySettingsRead.declare(declareReplicant);
const qrCodesReplicant = qrCodesRead.declare(declareReplicant);
const bgmStatusReplicant = bgmStatusRead.declare(declareReplicant);
const bgmTrackReasonsReplicant = bgmTrackReasonsRead.declare(declareReplicant);
const bgmBarFrameOnlyReplicant =
  bgmBarFrameOnlyRead.declare(declareReplicant);
const infoBarSettingsReplicant =
  infoBarSettingsRead.declare(declareReplicant);
const graphicsAssetsReplicant =
  graphicsAssetsRead.declare(declareReplicant);

// BGM の音声出口は待機画面のみ(単走・並走・dashboard には音声経路を作らない —
// これが「待機のときだけ鳴る」の成立機構)。React のライフサイクルに載せないのは、
// 音声パイプラインが画面の再レンダリングと独立に接続を維持し続けるため。
startBgmAudio(bgmStatusReplicant);

// 現在時刻取得は本番では Date を直接使用する(テストは hook 単体で fake timers を入れる)。
const realNow = (): Date => new Date();

const WaitingEntry = (): ReactElement => {
  const scheduleEnding = useReplicant(scheduleEndingReplicant);
  const waitingScheduleView = useReplicant(waitingScheduleViewReplicant);
  const gameCatalog = useReplicant(gameCatalogReplicant);
  const layoutDisplaySettings = useReplicant(layoutDisplaySettingsReplicant);
  const qrCodes = useReplicant(qrCodesReplicant);
  const bgmStatus = useReplicant(bgmStatusReplicant);
  const bgmTrackReasons = useReplicant(bgmTrackReasonsReplicant);
  const bgmBarFrameOnly = useReplicant(bgmBarFrameOnlyReplicant);
  const infoBarSettings = useReplicant(infoBarSettingsReplicant);
  const graphicsAssets = useReplicant(graphicsAssetsReplicant);
  const now = useNow({ now: realNow });
  return (
    <WaitingScreen
      scheduleEnding={scheduleEnding}
      waitingScheduleView={resolveWaitingEndingStart(waitingScheduleView, gameCatalog, scheduleEnding)}
      gameCatalog={gameCatalog}
      layoutDisplaySettings={layoutDisplaySettings}
      infoBarSettings={infoBarSettings}
      graphicsAssets={graphicsAssets}
      qrCodes={qrCodes}
      bgmStatus={bgmStatus}
      bgmTrackReasons={bgmTrackReasons}
      bgmBarFrameOnly={bgmBarFrameOnly}
      now={now}
    />
  );
};

mountScreen(<WaitingEntry />);
