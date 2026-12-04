import type { ReactElement } from 'react';

import { gameCatalogRead } from '@/application/master-catalog-read-contract';
import { currentGameIdRead } from '@/application/run-observation-contract';
import { PanelShell } from '@/bundle/dashboard/components/PanelShell';
import { useReplicant } from '@/bundle/dashboard/hooks/use-replicant';
import { declareReplicant } from '@/bundle/dashboard/lib/declare-replicant';
import { mountPanel } from '@/bundle/dashboard/lib/mount-panel';
import { StatusOverviewSection } from '@/bundle/dashboard/sections/status-overview';

// 状態俯瞰 panel (status-overview を単独表示)。
// 関心: currentGameId / gameCatalog の 2 Replicant を読み取り StatusOverviewSection に流し込むこと。
// 進行情報は操作する各 panel で表示するため、ここでは購読しない。
const currentGameIdReplicant =
  currentGameIdRead.declare(declareReplicant);
const gameCatalogReplicant = gameCatalogRead.declare(declareReplicant);

const StatusPanel = (): ReactElement => {
  const currentGameId = useReplicant(currentGameIdReplicant);
  const gameCatalog = useReplicant(gameCatalogReplicant);
  return (
    <StatusOverviewSection
      currentGameId={currentGameId}
      gameCatalog={gameCatalog}
    />
  );
};

mountPanel(
  <PanelShell>
    <StatusPanel />
  </PanelShell>,
);
