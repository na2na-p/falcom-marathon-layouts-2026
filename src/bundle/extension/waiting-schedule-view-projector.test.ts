
import { describe, expect, it, vi } from 'vitest';

import type { ScheduleEndingDTO } from '@/application/master-catalog-source';
import type { ActiveRunDTO } from '@/application/run-observation-contract';
import type { WaitingScheduleViewDTO } from '@/application/waiting-schedule-read-contract';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import {
  createWaitingScheduleViewProjector,
} from '@/bundle/extension/waiting-schedule-view-projector';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';
import type { RunDTO } from '@/domain/run/run';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantChangeSource } from '@/infrastructure/replicant/replicant-change-source';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

type WaitingScheduleViewProjector =
  ReturnType<typeof createWaitingScheduleViewProjector>;

const cell = <T>(initial: T | undefined): ReplicantValueStore<T> & ReplicantChangeSource<T> => {
  const value: MutableRef<T | undefined> = { current: initial };
  const listeners: MutableRef<readonly ((next: T | undefined) => void)[]> = { current: [] };
  return {
    get value(): T | undefined { return value.current; },
    set value(next) {
      // eslint-disable-next-line functional/immutable-data -- テスト境界の書込口
      value.current = next;
      listeners.current.forEach((listener) => { listener(next); });
    },
    on: (_event, handler): void => {
      // eslint-disable-next-line functional/immutable-data -- テスト境界の購読
      listeners.current = [...listeners.current, handler];
    },
    off: (_event, handler): void => {
      // eslint-disable-next-line functional/immutable-data -- テスト境界の購読解除
      listeners.current = listeners.current.filter((listener) => listener !== handler);
    },
  };
};

const write = <T>(replicant: ReplicantValueStore<T>, next: T | undefined): void => {
  // eslint-disable-next-line functional/immutable-data -- テスト境界の Replicant 更新
  replicant.value = next;
};

const entry = (overrides: Partial<ProgressEntryDTO> = {}): ProgressEntryDTO => ({
  gameId: 'current', status: 'scheduled', ...overrides,
});
const run = (overrides: Partial<RunDTO> = {}): RunDTO => ({
  gameId: 'current',
  correctionOffsetSeconds: 0,
  runnerStates: [{ performerId: 'runner', status: 'notStarted', pausedAccumulationSeconds: 0 }],
  ...overrides,
});
const running = (gameId: string): RunDTO => run({
  gameId,
  anchor: { actualStartTime: '2026-06-21T01:00:00.000Z' },
  runnerStates: [{ performerId: 'runner', status: 'running', pausedAccumulationSeconds: 0 }],
});
const schedule: LiveScheduleDTO = {
  entries: [
    entry({ gameId: 'before' }),
    entry({ status: 'current' }),
    entry({ gameId: 'next' }),
  ],
};
type Fixture = {
  readonly gameCatalogReplicant: ReturnType<typeof cell<GameCatalogDTO>>;
  readonly scheduleEndingReplicant: ReturnType<typeof cell<ScheduleEndingDTO | null>>;
  readonly liveScheduleReplicant: ReturnType<typeof cell<LiveScheduleDTO>>;
  readonly activeRunReplicant: ReturnType<typeof cell<ActiveRunDTO>>;
  readonly waitingScheduleViewReplicant: ReturnType<typeof cell<WaitingScheduleViewDTO>>;
  readonly logger: { readonly warn: ReturnType<typeof vi.fn<(message: string) => void>> };
  readonly projector: WaitingScheduleViewProjector;
};

const fixture = (live: LiveScheduleDTO | undefined, active: ActiveRunDTO | undefined): Fixture => {
  const gameCatalogReplicant = cell<GameCatalogDTO>(undefined);
  const scheduleEndingReplicant = cell<ScheduleEndingDTO | null>(undefined);
  const liveScheduleReplicant = cell(live);
  const activeRunReplicant = cell(active);
  const waitingScheduleViewReplicant = cell<WaitingScheduleViewDTO>(undefined);
  const logger = { warn: vi.fn<(message: string) => void>() };
  const projector = createWaitingScheduleViewProjector({
    errorReporter: NOOP_ERROR_REPORTER,
    liveScheduleReplicant, activeRunReplicant, waitingScheduleViewReplicant, logger,
    gameCatalogReplicant, scheduleEndingReplicant,
  });
  return { liveScheduleReplicant, activeRunReplicant, waitingScheduleViewReplicant, logger, projector,
    gameCatalogReplicant, scheduleEndingReplicant };
};

describe('待機予定の射影', () => {
  it('カタログ・終了行・予定の更新で開始予定を射影し、解除後は更新しない', () => {
    const f = fixture({ entries: [entry({ scheduledStartTime: '2026-06-21T11:00:00.000Z' })] }, undefined);
    using projector = f.projector;
    projector.start();
    write(f.gameCatalogReplicant, { games: [{
      id: 'current', title: '最終ゲーム', estimateSeconds: 3600, defaultPrepSeconds: 0, performers: [],
    }] });
    expect(f.waitingScheduleViewReplicant.value?.endingStartTime).toBe('2026-06-21T12:00:00.000Z');
    write(f.scheduleEndingReplicant, {
      title: '閉会', prepTimeSeconds: 600, estimateSeconds: 0, scheduledTime: undefined,
    });
    expect(f.waitingScheduleViewReplicant.value?.endingStartTime).toBe('2026-06-21T12:10:00.000Z');
    write(f.liveScheduleReplicant, { entries: [entry({ overrideScheduledTime: '2026-06-21T12:00:00.000Z' })] });
    expect(f.waitingScheduleViewReplicant.value?.endingStartTime).toBe('2026-06-21T13:10:00.000Z');
    projector[Symbol.dispose]();
    write(f.gameCatalogReplicant, { games: [] });
    write(f.scheduleEndingReplicant, null);
    expect(f.waitingScheduleViewReplicant.value?.endingStartTime).toBe('2026-06-21T13:10:00.000Z');
  });

  it.each([
    { name: '前のゲームの Run', active: { run: running('previous') } },
    { name: '空の Run', active: { run: null } },
    { name: '未取得の Run', active: undefined },
  ])('予定だけ切り替わり $name が残っていても新 current を先頭にする', ({ active }) => {
    const f = fixture(undefined, active);
    using projector = f.projector;
    projector.start();

    write(f.liveScheduleReplicant, schedule);

    expect(f.waitingScheduleViewReplicant.value?.upcomingEntries).toEqual(schedule.entries.slice(1));
  });

  it('Run が先に切り替わっても旧 closing の後の予定を先頭にする', () => {
    const f = fixture({ entries: [
      entry({ gameId: 'before' }),
      entry({ gameId: 'previous', status: 'closing' }),
      entry(),
      entry({ gameId: 'next' }),
    ] }, { run: running('previous') });
    using projector = f.projector;
    projector.start();

    write(f.activeRunReplicant, { run: run() });

    expect(f.waitingScheduleViewReplicant.value?.upcomingEntries.map((item) => item.gameId))
      .toEqual(['current', 'next']);
  });

  it('計測開始の通知直後に current を外し、リセットの通知直後に戻す', () => {
    const f = fixture(schedule, { run: run() });
    using projector = f.projector;
    projector.start();

    write(f.activeRunReplicant, { run: running('current') });

    expect(f.waitingScheduleViewReplicant.value?.upcomingEntries.map((item) => item.gameId)).toEqual(['next']);

    write(f.activeRunReplicant, { run: run() });

    expect(f.waitingScheduleViewReplicant.value?.upcomingEntries).toEqual(schedule.entries.slice(1));
  });

  it.each(['paused', 'finished', 'forfeit'] as const)('走者が %s の current も予定に含めない', (status) => {
    const f = fixture(schedule, { run: run({
      ...running('current'),
      runnerStates: [{ performerId: 'runner', status, pausedAccumulationSeconds: 0 }],
    }) });
    using projector = f.projector;

    projector.start();

    expect(f.waitingScheduleViewReplicant.value?.upcomingEntries.map((item) => item.gameId)).toEqual(['next']);
  });

  it('アンカーが残っていても全走者が未開始なら current を予定に含める', () => {
    const f = fixture(schedule, { run: run({ anchor: { actualStartTime: '2026-06-21T01:00:00.000Z' } }) });
    using projector = f.projector;

    projector.start();

    expect(f.waitingScheduleViewReplicant.value?.upcomingEntries).toEqual(schedule.entries.slice(1));
  });

  it('起動時の既存値をすぐ射影し、予定全件と終了行の材料を一度に書く', () => {
    const last = entry({
      gameId: 'last', scheduledStartTime: '2026-06-21T04:00:00.000Z',
      overrideScheduledTime: '2026-06-21T05:00:00.000Z',
    });
    const entries = [
      ...schedule.entries,
      ...Array.from({ length: 5 }, (_, index) => entry({ gameId: `later-${index}` })),
      last,
      entry({ gameId: 'cancelled', status: 'cancelled' }),
    ];
    const f = fixture({ entries }, { run: run() });
    using projector = f.projector;
    const writes = vi.fn();
    f.waitingScheduleViewReplicant.on('change', writes);

    projector.start();

    expect(writes).toHaveBeenCalledExactlyOnceWith({
      endingStartTime: null,
      upcomingEntries: entries.slice(1, -1),
      lastEntry: {
        gameId: 'last', startTime: '2026-06-21T05:00:00.000Z',
      },
    });
  });

  it('active 不在なら予定を先頭から選び、中止と完了を除く', () => {
    const f = fixture({ entries: [
      entry({ gameId: 'finished', status: 'finished' }),
      entry({ gameId: 'cancelled', status: 'cancelled' }),
      entry({ gameId: 'first' }), entry({ gameId: 'last' }),
    ] }, undefined);
    using projector = f.projector;

    projector.start();

    expect(f.waitingScheduleViewReplicant.value).toEqual({
      endingStartTime: null,
      upcomingEntries: [entry({ gameId: 'first' }), entry({ gameId: 'last' })],
      lastEntry: { gameId: 'last', startTime: null },
    });
  });

  it('予定が未取得または全件中止なら終了行の材料も空にする', () => {
    const f = fixture(undefined, undefined);
    using projector = f.projector;
    projector.start();
    expect(f.waitingScheduleViewReplicant.value).toEqual({
      upcomingEntries: [], lastEntry: null, endingStartTime: null,
    });

    write(f.liveScheduleReplicant, { entries: [entry({ status: 'cancelled' })] });

    expect(f.waitingScheduleViewReplicant.value).toEqual({
      upcomingEntries: [], lastEntry: null, endingStartTime: null,
    });
  });

  it('出力を読み戻さず、Proxy 越しの予定と走者結果の参照を残さない', () => {
    const source = entry({ runnerResults: [{ performerId: 'runner', finishTimeSeconds: 12 }] });
    const f = fixture({ entries: [new Proxy(source, {})] }, undefined);
    const written: MutableRef<WaitingScheduleViewDTO | undefined> = { current: undefined };
    using projector = createWaitingScheduleViewProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      ...f,
      waitingScheduleViewReplicant: {
        get value(): WaitingScheduleViewDTO | undefined { throw new Error('出力の読取は禁止'); },
        set value(next: WaitingScheduleViewDTO | undefined) {
          // eslint-disable-next-line functional/immutable-data -- テスト境界の出力観測
          written.current = next;
        },
      },
    });

    projector.start();

    expect(written.current?.upcomingEntries).toEqual([source]);
    expect(written.current?.upcomingEntries[0]).not.toBe(source);
    expect(written.current?.upcomingEntries[0]?.runnerResults).not.toBe(source.runnerResults);
    expect(written.current?.upcomingEntries[0]?.runnerResults?.[0]).not.toBe(source.runnerResults?.[0]);
    expect(written.current?.lastEntry).toEqual({ gameId: 'current', startTime: null });
    expect(written.current?.lastEntry).not.toBe(source);
  });

  it('再 start で購読を重複させず、dispose 後は両入力を更新しても出力しない', () => {
    const f = fixture(schedule, undefined);
    const writes = vi.fn();
    f.waitingScheduleViewReplicant.on('change', writes);
    f.projector.start();
    f.projector.start();
    writes.mockClear();

    write(f.activeRunReplicant, { run: running('current') });
    expect(writes).toHaveBeenCalledTimes(1);
    f.projector[Symbol.dispose]();
    f.projector.stop();
    write(f.activeRunReplicant, { run: null });
    write(f.liveScheduleReplicant, { entries: [] });

    expect(writes).toHaveBeenCalledTimes(1);
  });

  it('書込例外を警告にして、次の変更で射影を続ける', () => {
    const f = fixture(schedule, undefined);
    const record = vi.fn().mockImplementationOnce(() => { throw new Error('書込失敗'); });
    using projector = createWaitingScheduleViewProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      ...f,
      waitingScheduleViewReplicant: { set value(next: WaitingScheduleViewDTO | undefined) { record(next); } },
    });

    expect(() => { projector.start(); }).not.toThrow();
    expect(f.logger.warn).toHaveBeenCalledWith(expect.stringContaining('書込失敗'));
    write(f.activeRunReplicant, { run: running('current') });

    expect(record).toHaveBeenLastCalledWith({
      endingStartTime: null,
      upcomingEntries: [entry({ gameId: 'next' })],
      lastEntry: { gameId: 'next', startTime: null },
    });
  });
});
