import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GraphicsAssetsDTO } from '@/application/graphics-display-settings-read-contract';
import type { RaceScreen } from '@/bundle/graphics/screens/race-screen';
import { createClientReplicantDeclaration, createClientReplicantFixture } from '@/test/client-replicant-fixture';

type RaceScreenProps =
  Parameters<typeof RaceScreen>[0];

const graphicsAssets: GraphicsAssetsDTO = {
  runnerIconUrl: 'https://cdn.example.test/runner-a.png',
};
const assets = createClientReplicantFixture<GraphicsAssetsDTO>(graphicsAssets);
const entryMocks = {
  declaration: createClientReplicantDeclaration({
    graphicsAssets: assets.replicant,
  }),
  mountScreen: vi.fn<(node: ReactElement) => void>(),
  screen: vi.fn<(props: RaceScreenProps) => void>(),
  useNow: vi.fn((): Date => new Date(0)),
};

vi.mock('@/bundle/graphics/hooks/use-now', () => ({ useNow: entryMocks.useNow }));
vi.mock('@/bundle/graphics/lib/declare-replicant', () => ({ declareReplicant: entryMocks.declaration.declare }));
vi.mock('@/bundle/graphics/lib/mount-screen', () => ({ mountScreen: entryMocks.mountScreen }));
vi.mock('@/bundle/graphics/screens/race-screen', () => ({
  RaceScreen: (props: RaceScreenProps): ReactElement => {
    entryMocks.screen(props);
    return <div data-testid="mock-race-screen" />;
  },
}));

afterEach(cleanup);
beforeEach(async () => {
  vi.resetModules();
  assets.update(graphicsAssets);
  await import('@/bundle/graphics/entries/race');
});

describe('race entry', () => {
  it('graphicsAssets を購読し、更新値を RaceScreen へ渡す', () => {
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
