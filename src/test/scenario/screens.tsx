import { render } from '@testing-library/react';

import { parseAspectOverride } from '@/bundle/graphics/lib/parse-aspect-query';
import { resolveAspectRatio } from '@/bundle/graphics/lib/resolve-aspect-ratio';
import { RaceScreen } from '@/bundle/graphics/screens/race-screen';
import type { SingleScreenProps } from '@/bundle/graphics/screens/single-screen';
import { SingleScreen } from '@/bundle/graphics/screens/single-screen';
import { WaitingScreen } from '@/bundle/graphics/screens/waiting-screen';
import type { createScenarioWorld } from '@/test/scenario/scenario-world';

type World = ReturnType<typeof createScenarioWorld>;
const common = (
  world: World,
): Pick<
  SingleScreenProps,
  'gameCatalog' | 'layoutDisplaySettings' | 'infoBarSettings' | 'timerDisplay' | 'now'
> => ({
  gameCatalog: world.replicant('gameCatalog').value,
  layoutDisplaySettings: world.replicant('layoutDisplaySettings').value,
  infoBarSettings: world.replicant('infoBarSettings').value,
  timerDisplay: world.replicant('timerDisplay').value,
  now: new Date(),
});
const runProps = (world: World): SingleScreenProps => ({
  ...common(world),
  liveSchedule: world.replicant('runScheduleView').value,
  performerAccountDisplay:
    world.replicant('performerAccountDisplay').value,
  aspectRatio: resolveAspectRatio({
    override: undefined,
    catalogAspectRatio: world
      .replicant('gameCatalog')
      .value?.games.find(
        (game) => game.id === world.replicant('currentGameId').value?.gameId,
      )?.aspectRatio,
  }),
});
export const waiting = (world: World): ReturnType<typeof render> =>
  render(
    <WaitingScreen
      gameCatalog={world.replicant('gameCatalog').value}
      layoutDisplaySettings={world.replicant('layoutDisplaySettings').value}
      infoBarSettings={world.replicant('infoBarSettings').value}
      now={new Date()}
      waitingScheduleView={world.replicant('waitingScheduleView').value}
      scheduleEnding={world.replicant('scheduleEnding').value}
      qrCodes={world.replicant('qrCodes').value}
      bgmStatus={world.replicant('bgmStatus').value}
      bgmTrackReasons={world.replicant('bgmTrackReasons').value}
      bgmBarFrameOnly={world.replicant('bgmBarFrameOnly').value}
    />,
  );
export const single = (world: World): ReturnType<typeof render> =>
  render(<SingleScreen {...runProps(world)} />);
export const race = (world: World): ReturnType<typeof render> => {
  const props = runProps(world);
  const aspectRatio =
    props.aspectRatio === '4:3' || props.aspectRatio === '16:9' ? props.aspectRatio : '16:9';
  return render(
    <RaceScreen
      {...props}
      aspectRatio={aspectRatio}
      activeRun={world.replicant('activeRun').value}
    />,
  );
};

export const singleWithQuery = (world: World, search: string): ReturnType<typeof render> => {
  const props = runProps(world);
  return render(
    <SingleScreen
      {...props}
      aspectRatio={resolveAspectRatio({
        override: parseAspectOverride(search),
        catalogAspectRatio: props.aspectRatio,
      })}
    />,
  );
};

export const refreshWaiting = (world: World, screen: ReturnType<typeof render>): void => {
  screen.rerender(
    <WaitingScreen
      gameCatalog={world.replicant('gameCatalog').value}
      layoutDisplaySettings={world.replicant('layoutDisplaySettings').value}
      infoBarSettings={world.replicant('infoBarSettings').value}
      now={new Date()}
      waitingScheduleView={world.replicant('waitingScheduleView').value}
      scheduleEnding={world.replicant('scheduleEnding').value}
      qrCodes={world.replicant('qrCodes').value}
      bgmStatus={world.replicant('bgmStatus').value}
      bgmTrackReasons={world.replicant('bgmTrackReasons').value}
      bgmBarFrameOnly={world.replicant('bgmBarFrameOnly').value}
    />,
  );
};
