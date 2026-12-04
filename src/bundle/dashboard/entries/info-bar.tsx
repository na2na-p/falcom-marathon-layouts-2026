import type { ReactElement } from 'react';

import { infoBarSettingsRead } from '@/application/info-bar-settings-read-contract';
import { PanelShell } from '@/bundle/dashboard/components/PanelShell';
import { useReplicant } from '@/bundle/dashboard/hooks/use-replicant';
import { sendMessage } from '@/bundle/dashboard/lib/dashboard-send-message';
import { declareReplicant } from '@/bundle/dashboard/lib/declare-replicant';
import { mountPanel } from '@/bundle/dashboard/lib/mount-panel';
import { InfoBarSection } from '@/bundle/dashboard/sections/info-bar';

// 情報バー panel(infobar:set を単独表示)。
const infoBarSettingsReplicant =
  infoBarSettingsRead.declare(declareReplicant);

const InfoBarPanel = (): ReactElement => {
  const infoBarSettings = useReplicant(infoBarSettingsReplicant);
  return (
    <InfoBarSection
      sendMessage={sendMessage}
      infoBarSettings={infoBarSettings}
    />
  );
};

mountPanel(
  <PanelShell>
    <InfoBarPanel />
  </PanelShell>,
);
