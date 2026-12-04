import { cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FittedBroadcastTextProps } from '@/bundle/graphics/components/fitted-broadcast-text';
import { RaceScreen } from '@/bundle/graphics/screens/race-screen';
import type { SingleScreenProps } from '@/bundle/graphics/screens/single-screen';
import { SingleScreen } from '@/bundle/graphics/screens/single-screen';
import { WaitingScreen } from '@/bundle/graphics/screens/waiting-screen';
import type { GameDTO } from '@/domain/game/game';
import type { PerformerDTO } from '@/domain/performer/performer';

vi.mock('@/bundle/graphics/components/fitted-broadcast-text', () => ({
  FittedBroadcastText: (props: FittedBroadcastTextProps): ReactElement => (
    <span data-testid={props['data-testid']} data-glyph-center={String(props.preserveGlyphCenter ?? false)}>
      {props.text}
    </span>
  ),
}));

afterEach(cleanup);

const createPerformer = (role: PerformerDTO['role'], index: number): PerformerDTO => ({
  id: `${role}-${index}`,
  role,
  displayName: `${role}-${index}の長い表示名`,
  streamingChannel: 'twitch:dummyid_123456, youtube:another_long_channel',
  x: '@another_long_handle',
});

const createGame = (peoplePerRole: number): GameDTO => ({
  id: 'current',
  title: '長いゲームタイトル',
  category: 'Any%',
  platform: 'PC',
  estimateSeconds: 3600,
  defaultPrepSeconds: 300,
  performers: (['runner', 'commentator'] as const).flatMap((role) =>
    Array.from({ length: peoplePerRole }, (_, index) => createPerformer(role, index))),
});

const fixture = (aspectRatio: SingleScreenProps['aspectRatio'], peoplePerRole = 1): SingleScreenProps => ({
  liveSchedule: { entries: [{ gameId: 'current', status: 'current' }, { gameId: 'next', status: 'scheduled' }] },
  gameCatalog: { games: [createGame(peoplePerRole), { ...createGame(peoplePerRole), id: 'next' }] },
  timerDisplay: undefined,
  infoBarSettings: undefined,
  layoutDisplaySettings: undefined,
  performerAccountDisplay: undefined,
  now: new Date('2026-11-14T00:00:00Z'),
  aspectRatio,
});

describe('出演者カードの字形中心の指定', () => {
  it.each([
    ['single', '16:9', 1],
    ['single', '4:3', 1],
    ['race', '16:9', 1],
    ['race', '4:3', 1],
    ['kuro', '21:9', 1],
    ['kuro', '21:9', 2],
  ] as const)('%s %s 各役割%i人は名前と全アカウントだけの字形中心を保持する', (
    kind,
    aspectRatio,
    peoplePerRole,
  ) => {
    const props = fixture(aspectRatio, peoplePerRole);

    render(kind === 'race'
      ? <RaceScreen {...props} activeRun={undefined} />
      : <SingleScreen {...props} />);

    const names = screen.getAllByText(/の長い表示名$/);
    const handles = screen.getAllByText(/^(dummyid_123456|another_long_channel|another_long_handle)$/);
    expect(names).toHaveLength(peoplePerRole * 2);
    expect(handles).toHaveLength(peoplePerRole * 6);
    names.forEach((name) => { expect(name.getAttribute('data-glyph-center')).toBe('capital'); });
    handles.forEach((handle) => { expect(handle.getAttribute('data-glyph-center')).toBe('lowercase'); });
    const otherTexts = Array.from(document.querySelectorAll('[data-glyph-center]'))
      .filter((text) => ![...names, ...handles].some((performerText) => performerText === text));
    expect(otherTexts.length).toBeGreaterThan(0);
    otherTexts.forEach((text) => { expect(text.getAttribute('data-glyph-center')).toBe('false'); });
  });

  it('待機画面の文字は補正を有効にしない', () => {
    const props = fixture('16:9');

    render(<WaitingScreen
      gameCatalog={props.gameCatalog}
      now={props.now}
      waitingScheduleView={undefined}
      scheduleEnding={undefined}
      layoutDisplaySettings={undefined}
      qrCodes={undefined}
      bgmStatus={undefined}
      bgmBarFrameOnly={undefined}
      bgmTrackReasons={undefined}
    />);

    const texts = document.querySelectorAll('[data-glyph-center]');
    expect(texts.length).toBeGreaterThan(0);
    texts.forEach((text) => { expect(text.getAttribute('data-glyph-center')).toBe('false'); });
  });
});
