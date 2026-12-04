import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GraphicsAssetsDTO } from '@/application/graphics-display-settings-read-contract';
import type { CurrentGameIdDTO } from '@/application/run-observation-contract';
import type { SingleScreenProps } from '@/bundle/graphics/screens/single-screen';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import { createClientReplicantDeclaration, createClientReplicantFixture } from '@/test/client-replicant-fixture';

const graphicsAssets: GraphicsAssetsDTO = {
  eventLogoUrl: 'https://cdn.example.test/event-logo-a.png',
};
const assets = createClientReplicantFixture<GraphicsAssetsDTO>(graphicsAssets);
const current = createClientReplicantFixture<CurrentGameIdDTO>(undefined);
const catalog = createClientReplicantFixture<GameCatalogDTO>(undefined);
const entryMocks = {
  declaration: createClientReplicantDeclaration({
    graphicsAssets: assets.replicant,
    currentGameId: current.replicant, gameCatalog: catalog.replicant,
  }),
  mountScreen: vi.fn<(node: ReactElement) => void>(),
  screen: vi.fn<(props: SingleScreenProps) => void>(),
  useNow: vi.fn((): Date => new Date(0)),
};

vi.mock('@/bundle/graphics/hooks/use-now', () => ({ useNow: entryMocks.useNow }));
vi.mock('@/bundle/graphics/lib/declare-replicant', () => ({ declareReplicant: entryMocks.declaration.declare }));
vi.mock('@/bundle/graphics/lib/mount-screen', () => ({ mountScreen: entryMocks.mountScreen }));
vi.mock('@/bundle/graphics/screens/single-screen', () => ({
  SingleScreen: (props: SingleScreenProps): ReactElement => {
    entryMocks.screen(props);
    return <div data-testid="mock-single-screen" />;
  },
}));

afterEach(cleanup);
beforeEach(async () => {
  vi.resetModules();
  assets.update(graphicsAssets);
  current.update(undefined);
  catalog.update(undefined);
  await import('@/bundle/graphics/entries/single');
});

describe('single entry', () => {
  it('catalog の 21:9 を専用画面に渡す', () => {
    current.update({ gameId: 'g' });
    catalog.update({ games: [{
      id: 'g', title: '対象ゲーム', aspectRatio: '21:9', estimateSeconds: 1200, defaultPrepSeconds: 60,
      performers: [{ id: 'runner', displayName: '走者', role: 'runner' }],
    }] });
    render(entryMocks.mountScreen.mock.calls[0]?.[0] ?? <div />);
    expect(entryMocks.screen).toHaveBeenLastCalledWith(expect.objectContaining({ aspectRatio: '21:9' }));
  });

  it('graphicsAssets を購読し、更新値を SingleScreen へ渡す', () => {
    render(entryMocks.mountScreen.mock.calls[0]?.[0] ?? <div />);
    expect(entryMocks.declaration.calls).toHaveBeenCalledWith('graphicsAssets');
    expect(entryMocks.screen).toHaveBeenLastCalledWith(expect.objectContaining({ graphicsAssets }));
    const updatedAssets: GraphicsAssetsDTO = {
      eventLogoUrl: 'https://cdn.example.test/event-logo-b.png',
      runnerIconUrl: 'https://cdn.example.test/runner-b.png',
      commentatorIconUrl: 'https://cdn.example.test/commentator-b.png',
      bgmIconUrl: 'https://cdn.example.test/bgm-icon-b.png',
    };
    act(() => { assets.update(updatedAssets); });
    expect(entryMocks.screen).toHaveBeenLastCalledWith(expect.objectContaining({ graphicsAssets: updatedAssets }));
  });
});
