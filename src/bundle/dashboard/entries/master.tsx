import { PanelShell } from '@/bundle/dashboard/components/PanelShell';
import { sendMessage } from '@/bundle/dashboard/lib/dashboard-send-message';
import { mountPanel } from '@/bundle/dashboard/lib/mount-panel';
import { MasterImportSection } from '@/bundle/dashboard/sections/master-import';

// マスタ取込 panel(master:import を単独表示)。
// 関心: sendMessage を MasterImportSection に渡すだけ。Replicant 購読は不要。
mountPanel(
  <PanelShell>
    <MasterImportSection sendMessage={sendMessage} />
  </PanelShell>,
);
