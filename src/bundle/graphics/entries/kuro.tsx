import type { ReactElement } from 'react';

import {
  graphicsAssetsRead,
  layoutDisplaySettingsRead,
  performerAccountDisplayRead,
} from '@/application/graphics-display-settings-read-contract';
import { infoBarSettingsRead } from '@/application/info-bar-settings-read-contract';
import { gameCatalogRead } from '@/application/master-catalog-read-contract';
import { timerDisplayRead } from '@/application/run-observation-contract';
import { runScheduleViewRead } from '@/application/schedule-read-contract';
import { useNow } from '@/bundle/graphics/hooks/use-now';
import { useReplicant } from '@/bundle/graphics/hooks/use-replicant';
import { declareReplicant } from '@/bundle/graphics/lib/declare-replicant';
import { mountScreen } from '@/bundle/graphics/lib/mount-screen';
import type { RenderableAspectRatio } from '@/bundle/graphics/lib/resolve-aspect-ratio';
import { SingleScreen } from '@/bundle/graphics/screens/single-screen';

const runScheduleViewReplicant = runScheduleViewRead.declare(declareReplicant);
const gameCatalogReplicant = gameCatalogRead.declare(declareReplicant);
const layoutDisplaySettingsReplicant = layoutDisplaySettingsRead.declare(declareReplicant);
const performerAccountDisplayReplicant = performerAccountDisplayRead.declare(declareReplicant);
const timerDisplayReplicant = timerDisplayRead.declare(declareReplicant);
const infoBarSettingsReplicant = infoBarSettingsRead.declare(declareReplicant);
const graphicsAssetsReplicant = graphicsAssetsRead.declare(declareReplicant);

const fixedAspectRatio: RenderableAspectRatio = '21:9';

const KuroEntry = (): ReactElement => {
  const schedule = useReplicant(runScheduleViewReplicant);
  const catalog = useReplicant(gameCatalogReplicant);
  const settings = useReplicant(layoutDisplaySettingsReplicant);
  const accounts = useReplicant(performerAccountDisplayReplicant);
  const timer = useReplicant(timerDisplayReplicant);
  const infoBar = useReplicant(infoBarSettingsReplicant);
  const assets = useReplicant(graphicsAssetsReplicant);
  const now = useNow({ now: () => new Date() });
  return (
    <SingleScreen
      liveSchedule={schedule}
      gameCatalog={catalog}
      timerDisplay={timer}
      infoBarSettings={infoBar}
      layoutDisplaySettings={settings}
      performerAccountDisplay={accounts}
      now={now}
      aspectRatio={fixedAspectRatio}
      graphicsAssets={assets}
    />
  );
};

mountScreen(<KuroEntry />);
