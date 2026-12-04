import type { RenderResult } from '@testing-library/react';
import { render } from '@testing-library/react';
import type { Mock } from 'vitest';

import type { TimerDisplayDTO } from '@/application/run-observation-contract';
import { SchedulePanelSection } from '@/bundle/dashboard/sections/schedule-panel';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import { ok } from '@/domain/shared/result';
import { createMessageTransportMock } from '@/test/message-transport-mock';

export const schedule: LiveScheduleDTO = {
  entries: [
    { gameId: 'g-1', status: 'current' },
    { gameId: 'g-2', status: 'scheduled' },
    { gameId: 'g-3', status: 'scheduled' },
  ],
};

export const catalog: GameCatalogDTO = {
  games: [
    {
      id: 'g-1',
      title: 'Title-1',
      estimateSeconds: 1000,
      defaultPrepSeconds: 100,
      performers: [
        { id: 'p-1', displayName: 'P1', role: 'runner' },
      ],
    },
    {
      id: 'g-2',
      title: 'Title-2',
      estimateSeconds: 1000,
      defaultPrepSeconds: 100,
      performers: [
        { id: 'p-2', displayName: 'P2', role: 'runner' },
      ],
    },
    {
      id: 'g-3',
      title: 'Title-3',
      estimateSeconds: 1000,
      defaultPrepSeconds: 100,
      performers: [
        { id: 'p-3', displayName: 'P3', role: 'runner' },
      ],
    },
    {
      id: 'g-99',
      title: 'Backup',
      estimateSeconds: 600,
      defaultPrepSeconds: 60,
      performers: [
        { id: 'p-99', displayName: 'P99', role: 'runner' },
      ],
    },
  ],
};

export const renderPanel = (
  sendMessage: Mock,
  liveSchedule: LiveScheduleDTO | undefined = schedule,
  gameCatalog: GameCatalogDTO | undefined = catalog,
  timerDisplay: TimerDisplayDTO | undefined = undefined,
): RenderResult => {
  const { transport, send } = createMessageTransportMock();
  send.mockImplementation(sendMessage);
  return render(
    <SchedulePanelSection
      sendMessage={transport}
      liveSchedule={liveSchedule}
      gameCatalog={gameCatalog}
      timerDisplay={timerDisplay}
    />,
  );
};

export const mutationOk = ok({
  affectedGameId: 'g-1',
  recalculated: true,
  mirrored: true,
});

export const progressOk = ok({
  committed: true,
  currentGameId: 'g-2',
  hasNext: true,
});
