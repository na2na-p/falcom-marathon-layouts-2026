import type { GameDTO } from '@/domain/game/game';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';
import type { ScenarioWorld } from '@/test/scenario/scenario-world';

export const game = (world: ScenarioWorld, title: string): GameDTO => {
  const found = world.replicant('gameCatalog').value?.games.find((entry) => entry.title === title);
  if (found === undefined) {
    throw new Error(`ゲーム「${title}」が見つかりません`);
  }
  return found;
};

export const scheduleEntry = (world: ScenarioWorld, title: string): ProgressEntryDTO => {
  const target = game(world, title);
  const found = world.replicant('liveSchedule').value?.entries
    .find((entry) => entry.gameId === target.id);
  if (found === undefined) {
    throw new Error(`ゲーム「${title}」の予定が見つかりません`);
  }
  return found;
};

export const runner = (
  world: ScenarioWorld,
  title: string,
  runnerName: string,
): { readonly gameId: string; readonly performerId: string } => {
  const target = game(world, title);
  const found = target.performers.find((entry) => entry.role === 'runner' && entry.displayName === runnerName);
  if (found === undefined) {
    throw new Error(`ゲーム「${title}」の走者「${runnerName}」が見つかりません`);
  }
  return { gameId: target.id, performerId: found.id };
};
type World = ScenarioWorld;
export const importMaster = async (world: World): Promise<void> => {
  await world.success('master:import', { mode: 'replace' });
};
export const reflectNextGame = async (world: World, title: string): Promise<void> => {
  await world.success('schedule:advanceFromClosing', {
    gameId: game(world, title).id,
  });
};

export const switchToGame = async (world: World, title: string): Promise<void> => {
  await world.success('schedule:goTo', {
    target: { gameId: game(world, title).id },
    commit: true,
  });
};

export const startAllRunners = async (world: World, title: string): Promise<void> => {
  await world.success('master:startAll', { gameId: game(world, title).id });
};

export const startRunner = async (world: World, title: string, runnerName: string): Promise<void> => {
  await world.success('runner:start', runner(world, title, runnerName));
};

export const finishRunner = async (world: World, title: string, runnerName: string): Promise<void> => {
  await world.success('runner:finish', runner(world, title, runnerName));
};

export const forfeitRunner = async (
  world: World,
  title: string,
  runnerName: string,
): Promise<void> => {
  await world.success('runner:forfeit', {
    ...runner(world, title, runnerName),
    reason: '体調不良',
  });
};
