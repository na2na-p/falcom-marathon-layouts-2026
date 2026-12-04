
import type { ActiveRunDTO, CurrentGameIdDTO, TimerDisplayDTO } from '@/application/run-observation-contract';
import type { MasterOpResult } from '@/application/runner-timing-contract';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import { ok } from '@/domain/shared/result';

type Ok<T> =
  ReturnType<typeof ok<T>>;

export const baseCurrent: CurrentGameIdDTO = { gameId: 'g-7' };

export const baseTimer: TimerDisplayDTO = {
  gameId: 'g-7',
  elapsedSeconds: 125,
  status: 'running',
};

// 単走時の重複操作を避けるため、全員操作は並走時だけ表示する。
export const baseCatalog: GameCatalogDTO = {
  games: [
    {
      id: 'g-7',
      title: 'タイトル A',
      estimateSeconds: 1800,
      defaultPrepSeconds: 300,
      performers: [
        { id: 'p-1', displayName: '走者A', role: 'runner' },
        { id: 'p-2', displayName: '走者B', role: 'runner' },
        { id: 'p-3', displayName: 'コメンタリ', role: 'commentator' },
      ],
    },
  ],
};

export const baseActiveRun: ActiveRunDTO = {
  run: {
    gameId: 'g-7',
    correctionOffsetSeconds: 0,
    anchor: { actualStartTime: '2026-06-20T13:00:00+09:00' },
    runnerStates: [
      {
        performerId: 'p-1',
        status: 'running',
        pausedAccumulationSeconds: 0,
      },
      {
        performerId: 'p-2',
        status: 'finished',
        pausedAccumulationSeconds: 0,
        finishTimeSeconds: 1234,
      },
    ],
  },
};

export const okTimer = (gameId: string): Ok<MasterOpResult> =>
  ok<MasterOpResult>({
    gameId,
    status: 'running',
    elapsedSeconds: 0,
    actualStartTime: '2026-06-20T13:00:00+09:00',
    startedPerformerIds: ['p-1', 'p-2'],
  });

// 単走時は走者行と重複するため、全員操作は表示しない。
export const soloCatalog: GameCatalogDTO = {
  games: [
    {
      id: 'g-solo',
      title: '単走ゲーム',
      estimateSeconds: 900,
      defaultPrepSeconds: 60,
      performers: [
        { id: 'p-solo', displayName: 'ソロ走者', role: 'runner' },
      ],
    },
  ],
};

export const soloActiveRun: ActiveRunDTO = {
  run: {
    gameId: 'g-solo',
    correctionOffsetSeconds: 0,
    anchor: { actualStartTime: '2026-06-20T13:00:00+09:00' },
    runnerStates: [
      {
        performerId: 'p-solo',
        status: 'running',
        pausedAccumulationSeconds: 0,
      },
    ],
  },
};
