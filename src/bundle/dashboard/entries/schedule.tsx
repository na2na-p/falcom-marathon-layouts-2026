import type { ReactElement } from 'react';

import { gameCatalogRead } from '@/application/master-catalog-read-contract';
import { activeRunRead, currentGameIdRead, timerDisplayRead } from '@/application/run-observation-contract';
import { liveScheduleRead } from '@/application/schedule-read-contract';
import { PanelShell } from '@/bundle/dashboard/components/PanelShell';
import { useReplicant } from '@/bundle/dashboard/hooks/use-replicant';
import { sendMessage } from '@/bundle/dashboard/lib/dashboard-send-message';
import { declareReplicant } from '@/bundle/dashboard/lib/declare-replicant';
import { mountPanel } from '@/bundle/dashboard/lib/mount-panel';
import { SchedulePanelSection } from '@/bundle/dashboard/sections/schedule-panel';
import { TimerControlSection } from '@/bundle/dashboard/sections/timer-control';

// スケジュール panel (進行制御 + 編集を 1 iframe に統合・row + drag + 動詞型ボタン)。
// 関心: insertBackup / skip / reorder / overridePlan を row 単位で直感的に操作できるようにする。
const liveScheduleReplicant = liveScheduleRead.declare(declareReplicant);
const gameCatalogReplicant = gameCatalogRead.declare(declareReplicant);
const currentGameIdReplicant = currentGameIdRead.declare(declareReplicant);
const timerDisplayReplicant = timerDisplayRead.declare(declareReplicant);
const activeRunReplicant = activeRunRead.declare(declareReplicant);

const SchedulePanel = (): ReactElement => {
  const liveSchedule = useReplicant(liveScheduleReplicant);
  const gameCatalog = useReplicant(gameCatalogReplicant);
  const currentGameId = useReplicant(currentGameIdReplicant);
  const timerDisplay = useReplicant(timerDisplayReplicant);
  const activeRun = useReplicant(activeRunReplicant);
  return (
    <SchedulePanelSection
      sendMessage={sendMessage}
      liveSchedule={liveSchedule}
      gameCatalog={gameCatalog}
      timerDisplay={timerDisplay}
      timerControls={
        <TimerControlSection
          sendMessage={sendMessage}
          currentGameId={currentGameId}
          timerDisplay={timerDisplay}
          gameCatalog={gameCatalog}
          activeRun={activeRun}
        />
      }
    />
  );
};

mountPanel(
  <PanelShell>
    <SchedulePanel />
  </PanelShell>,
);
