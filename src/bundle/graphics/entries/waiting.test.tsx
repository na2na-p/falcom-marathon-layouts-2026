import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GraphicsAssetsDTO } from '@/application/graphics-display-settings-read-contract';
import type { WaitingScreen } from '@/bundle/graphics/screens/waiting-screen';
import type { InfoBarSettingsDTO } from '@/domain/infobar/info-bar-settings';
import { createClientReplicantDeclaration, createClientReplicantFixture } from '@/test/client-replicant-fixture';

type WaitingScreenProps =
  Parameters<typeof WaitingScreen>[0];

const graphicsAssets: GraphicsAssetsDTO = {
  eventLogoUrl: 'https://cdn.example.test/event-logo-a.png',
};
const assets = createClientReplicantFixture<GraphicsAssetsDTO>(graphicsAssets);
const infoBarSettings: InfoBarSettingsDTO = {
  items: ['お知らせ1', 'お知らせ2'], displayMode: 'rotation', rotationIntervalSeconds: 15,
};
const infoBar = createClientReplicantFixture<InfoBarSettingsDTO>(infoBarSettings);
const entryMocks = {
  declaration: createClientReplicantDeclaration({
    graphicsAssets: assets.replicant,
    infoBarSettings: infoBar.replicant,
  }),
  mountScreen: vi.fn<(node: ReactElement) => void>(),
  screen: vi.fn<(props: WaitingScreenProps) => void>(),
  useNow: vi.fn((): Date => new Date(0)),
  startBgmAudio: vi.fn(),
};

vi.mock('@/bundle/graphics/hooks/use-now', () => ({ useNow: entryMocks.useNow }));
vi.mock('@/bundle/graphics/lib/declare-replicant', () => ({ declareReplicant: entryMocks.declaration.declare }));
vi.mock('@/bundle/graphics/lib/mount-screen', () => ({ mountScreen: entryMocks.mountScreen }));
vi.mock('@/bundle/graphics/lib/bgm-audio', () => ({ startBgmAudio: entryMocks.startBgmAudio }));
vi.mock('@/bundle/graphics/screens/waiting-screen', () => ({
  WaitingScreen: (props: WaitingScreenProps): ReactElement => {
    entryMocks.screen(props);
    return <div data-testid="mock-waiting-screen" />;
  },
}));

afterEach(cleanup);
beforeEach(async () => {
  vi.resetModules();
  assets.update(graphicsAssets);
  infoBar.update(infoBarSettings);
  await import('@/bundle/graphics/entries/waiting');
});

describe('waiting entry', () => {
  it('infoBarSettings を購読して WaitingScreen へ渡す', () => {
    const node = entryMocks.mountScreen.mock.calls[0]?.[0];
    expect(node).toBeTruthy();
    render(node ?? <div />);
    expect(entryMocks.declaration.calls).toHaveBeenCalledWith('infoBarSettings');
    expect(entryMocks.screen).toHaveBeenCalledWith(expect.objectContaining({ infoBarSettings }));
  });

  it('待機画面だけで BGM 音声を開始する', () => {
    expect(entryMocks.startBgmAudio).toHaveBeenCalledTimes(1);
  });

  it('graphicsAssets を購読し、更新値を WaitingScreen へ渡す', () => {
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
