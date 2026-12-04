import type { ReactElement } from 'react';

import {
  graphicsAssetsRead,
  layoutDisplaySettingsRead,
  performerAccountDisplayRead,
} from '@/application/graphics-display-settings-read-contract';
import { infoBarSettingsRead } from '@/application/info-bar-settings-read-contract';
import { gameCatalogRead } from '@/application/master-catalog-read-contract';
import { activeRunRead, currentGameIdRead, timerDisplayRead } from '@/application/run-observation-contract';
import { runScheduleViewRead } from '@/application/schedule-read-contract';
import { useNow } from '@/bundle/graphics/hooks/use-now';
import { useReplicant } from '@/bundle/graphics/hooks/use-replicant';
import { declareReplicant } from '@/bundle/graphics/lib/declare-replicant';
import { mountScreen } from '@/bundle/graphics/lib/mount-screen';
import { parseAspectOverride } from '@/bundle/graphics/lib/parse-aspect-query';
import { resolveAspectRatio } from '@/bundle/graphics/lib/resolve-aspect-ratio';
import { RaceScreen } from '@/bundle/graphics/screens/race-screen';

// 並走 entry。取り込み範囲アスペクト比は現在ゲームの catalog.aspectRatio を既定として
// 自動適用し、URL query ?aspect= が明示されている場合のみ手動 override として優先する。
// graphics は表示のみで Replicant への書込・extension への message 送信は行わない。
//
// スケジュール表示は liveSchedule ではなく runScheduleView(進行凍結ビュー)を購読する。
// dashboard 編集(バックアップ差し込み・並べ替え・スキップ・時刻/準備時間の手動上書き)や
// 開始予定時刻の周期再計算は配信画面へ即時反映させず、次の Run へ進行するまで変更前の表示を維持する
// (extension の run-schedule-view-projector が active gameId 変化時のみ snapshot を発行する)。
// アスペクト解決に使う currentGameId はリアルタイムのままで良い(表示ゲームの取り込み範囲は進行に追従)。
const runScheduleViewReplicant =
  runScheduleViewRead.declare(declareReplicant);
const gameCatalogReplicant = gameCatalogRead.declare(declareReplicant);
const layoutDisplaySettingsReplicant =
  layoutDisplaySettingsRead.declare(declareReplicant);
const performerAccountDisplayReplicant =
  performerAccountDisplayRead.declare(declareReplicant);
const timerDisplayReplicant =
  timerDisplayRead.declare(declareReplicant);
const infoBarSettingsReplicant =
  infoBarSettingsRead.declare(declareReplicant);
const activeRunReplicant = activeRunRead.declare(declareReplicant);
const currentGameIdReplicant =
  currentGameIdRead.declare(declareReplicant);
const graphicsAssetsReplicant =
  graphicsAssetsRead.declare(declareReplicant);

// 現在時刻取得は本番では Date を直接使用する(テストは hook 単体で fake timers を入れる)。
const realNow = (): Date => new Date();

// 手動 override は起動時 1 度だけ解決する(OBS scene 切替=新規ロードで再解決される運用)。
const aspectOverride = parseAspectOverride(window.location.search);

const RaceEntry = (): ReactElement => {
  const runScheduleView = useReplicant(runScheduleViewReplicant);
  const gameCatalog = useReplicant(gameCatalogReplicant);
  const layoutDisplaySettings = useReplicant(layoutDisplaySettingsReplicant);
  const performerAccountDisplay = useReplicant(
    performerAccountDisplayReplicant,
  );
  const timerDisplay = useReplicant(timerDisplayReplicant);
  const infoBarSettings = useReplicant(infoBarSettingsReplicant);
  const activeRun = useReplicant(activeRunReplicant);
  const currentGameId = useReplicant(currentGameIdReplicant);
  const graphicsAssets = useReplicant(graphicsAssetsReplicant);
  const now = useNow({ now: realNow });
  // 現在ゲームは currentGameId Replicant で引き当てる(catalog 未取得・不在時は既定へ倒す)。
  const currentGame = gameCatalog?.games.find(
    (g) => g.id === currentGameId?.gameId,
  );
  const aspectRatio = resolveAspectRatio({
    override: aspectOverride,
    catalogAspectRatio: currentGame?.aspectRatio,
  });
  return (
    <RaceScreen
      liveSchedule={runScheduleView}
      gameCatalog={gameCatalog}
      timerDisplay={timerDisplay}
      infoBarSettings={infoBarSettings}
      layoutDisplaySettings={layoutDisplaySettings}
      performerAccountDisplay={performerAccountDisplay}
      activeRun={activeRun}
      now={now}
      aspectRatio={aspectRatio}
      graphicsAssets={graphicsAssets}
    />
  );
};

mountScreen(<RaceEntry />);
