import type { ReactElement } from 'react';

import { PanelShell } from '@/bundle/dashboard/components/PanelShell';
import { mountPanel } from '@/bundle/dashboard/lib/mount-panel';

const TimerPanel = (): ReactElement => (
  <section>
    <h2>ゲーム進行</h2>
    <p>タイマーと走者操作は配信進行パネルに統合されています。</p>
    <a href="./schedule.html">配信進行を開く</a>
  </section>
);

mountPanel(
  <PanelShell>
    <TimerPanel />
  </PanelShell>,
);
