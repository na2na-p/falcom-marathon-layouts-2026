import type { ReactElement } from 'react';

import {
  layoutDisplaySettingsRead,
  performerAccountDisplayRead,
  qrCodesRead,
} from '@/application/graphics-display-settings-read-contract';
import { PanelShell } from '@/bundle/dashboard/components/PanelShell';
import { useReplicant } from '@/bundle/dashboard/hooks/use-replicant';
import { sendMessage } from '@/bundle/dashboard/lib/dashboard-send-message';
import { declareReplicant } from '@/bundle/dashboard/lib/declare-replicant';
import { mountPanel } from '@/bundle/dashboard/lib/mount-panel';
import { LayoutDisplaySection } from '@/bundle/dashboard/sections/layout-display';
import { PerformerAccountSection } from '@/bundle/dashboard/sections/performer-account';
import { QrCodesSection } from '@/bundle/dashboard/sections/qr-codes';

// レイアウト表示 panel。waiting/single/race graphics の表示設定 3 系統を 1 panel に集約する:
//   - 日付トグル (layoutDisplay:set)
//   - QR コード URL 2 件 (qrCodes:set・waiting 右下)
//   - 出演者アカウント(配信先/X)の交互表示周期 (performerAccount:set・single/race 配信欄)
// いずれも軽量 UI 設定で集約・UseCase を介さない handler 直書込パターン。
const layoutDisplaySettingsReplicant =
  layoutDisplaySettingsRead.declare(declareReplicant);
const qrCodesReplicant = qrCodesRead.declare(declareReplicant);
const performerAccountDisplayReplicant =
  performerAccountDisplayRead.declare(declareReplicant);

const LayoutPanel = (): ReactElement => {
  const layoutDisplaySettings = useReplicant(layoutDisplaySettingsReplicant);
  const qrCodes = useReplicant(qrCodesReplicant);
  const performerAccountDisplay = useReplicant(
    performerAccountDisplayReplicant,
  );
  return (
    <>
      <LayoutDisplaySection
        sendMessage={sendMessage}
        layoutDisplaySettings={layoutDisplaySettings}
      />
      <QrCodesSection sendMessage={sendMessage} qrCodes={qrCodes} />
      <PerformerAccountSection
        sendMessage={sendMessage}
        performerAccountDisplay={performerAccountDisplay}
      />
    </>
  );
};

mountPanel(
  <PanelShell>
    <LayoutPanel />
  </PanelShell>,
);
