import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ActiveRunDTO, TimerDisplayDTO } from '@/application/run-observation-contract';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import { createTimerDisplayProjector } from '@/bundle/extension/timer-display-projector';
import { createGameId, type GameId } from '@/domain/game/game-id';
import {
  createPerformerId,
  type PerformerId,
} from '@/domain/performer/performer-id';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';
import type { RunDTO } from '@/domain/run/run';
import { Run } from '@/domain/run/run';
import { isOk } from '@/domain/shared/result';
import {
  createWallClockTime,
  type WallClockTime,
} from '@/domain/time/wall-clock-time';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantChangeSource } from '@/infrastructure/replicant/replicant-change-source';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';
import { RunReplicantRepository } from '@/infrastructure/replicant/run-replicant-repository';

// テスト前提崩れ時に共通で打ち切るヘルパ。VO の不変条件は本テストの関心外。
const buildGameId = (raw: string): GameId => {
  const r = createGameId(raw);
  if (!isOk(r)) throw new Error('テスト前提崩れ: GameId 構築失敗');
  return r.data;
};
const buildPerformerId = (raw: string): PerformerId => {
  const r = createPerformerId(raw);
  if (!isOk(r)) throw new Error('テスト前提崩れ: PerformerId 構築失敗');
  return r.data;
};
const buildWallClockTime = (iso: string): WallClockTime => {
  const r = createWallClockTime(iso);
  if (!isOk(r)) throw new Error('テスト前提崩れ: WallClockTime 構築失敗');
  return r.data;
};

// 共通の基準時刻群。
const ANCHOR_ISO = '2026-06-21T10:00:00.000Z';
const PAUSED_AT_ISO = '2026-06-21T10:00:05.000Z';
const FINISHED_AT_ISO = '2026-06-21T10:00:05.000Z';
const NOW_ISO_AT_10S = '2026-06-21T10:00:10.000Z';

// notStarted の Run DTO (Start 前)。
const buildNotStartedRunDTO = (gameId: string): RunDTO => {
  const r = Run.create(buildGameId(gameId), [buildPerformerId('p-1')]);
  if (!isOk(r)) throw new Error('テスト前提崩れ: Run.create 失敗');
  return r.data.toSnapshot();
};

// タイマー起動済の Run を 1 行で組む test ヘルパ。
const buildStartedRun = (gameId: string): Run => {
  const created = Run.create(buildGameId(gameId), [buildPerformerId('p-1')]);
  if (!isOk(created)) throw new Error('テスト前提崩れ: Run.create 失敗');
  const started = created.data.start(buildWallClockTime(ANCHOR_ISO));
  if (!isOk(started)) throw new Error('テスト前提崩れ: Run.start 失敗');
  return started.data;
};

// running の Run DTO(ANCHOR_ISO で start 済)。
const buildRunningRunDTO = (gameId: string): RunDTO =>
  buildStartedRun(gameId).toSnapshot();

// paused の Run DTO(running 後に PAUSED_AT_ISO で走者ごとに pauseRunner)。
const buildPausedRunDTO = (gameId: string): RunDTO => {
  const paused = buildStartedRun(gameId).pauseRunner(
    buildPerformerId('p-1'),
    buildWallClockTime(PAUSED_AT_ISO),
  );
  if (!isOk(paused)) throw new Error('テスト前提崩れ: Run.pauseRunner 失敗');
  return paused.data.toSnapshot();
};

const buildFinishedRunDTO = (gameId: string): RunDTO => {
  const finished = buildStartedRun(gameId).finishRunner(
    buildPerformerId('p-1'),
    buildWallClockTime(FINISHED_AT_ISO),
  );
  if (!isOk(finished)) throw new Error('テスト前提崩れ: Run.finishRunner 失敗');
  return finished.data.toSnapshot();
};

// LiveSchedule.entries の active(current/closing)有無を切替えるための簡易 builder。
// projector は status のみ判定するため、gameId は最小限の固定値で足る。
const buildLiveSchedule = (
  entries: readonly { readonly gameId: string; readonly status: ProgressEntryDTO['status'] }[],
): LiveScheduleDTO => ({ entries });

// fake timers を使う wiring を 1 箇所にまとめる(各 it で重複しないようにする)。
// liveSchedule は省略時 entries 空(active 不在 = 完全停止)とし、active 維持を検証する it だけ明示注入する。
const buildFixture = (params: {
  readonly activeRun: ActiveRunDTO | undefined;
  readonly liveSchedule?: LiveScheduleDTO | undefined;
  readonly dateNow: () => string;
}): {
  readonly activeRunReplicant: ReplicantValueStore<ActiveRunDTO>;
  readonly liveScheduleReplicant: ReplicantValueStore<LiveScheduleDTO>;
  readonly timerDisplayReplicant: ReplicantValueStore<TimerDisplayDTO>;
  readonly projector: ReturnType<typeof createTimerDisplayProjector>;
} => {
  const activeRunReplicant = cell<ActiveRunDTO>(params.activeRun);
  const liveScheduleReplicant = cell<LiveScheduleDTO>(params.liveSchedule ?? { entries: [] });
  const runRepository = new RunReplicantRepository(activeRunReplicant, NOOP_ERROR_REPORTER);
  const timerDisplayReplicant: ReplicantValueStore<TimerDisplayDTO> = {
    value: undefined,
  };
  // fake timers 下で globalThis.setInterval/clearInterval を経由する
  // (vi.useFakeTimers が globalThis のタイマー API を差し替えるため、これで vi.advanceTimersByTime が機能する)。
  const projector = createTimerDisplayProjector({
    errorReporter: NOOP_ERROR_REPORTER,
    activeRunReplicant,
    liveScheduleReplicant,
    runRepository,
    timerDisplayReplicant,
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    dateNow: params.dateNow,
  });
  return {
    activeRunReplicant,
    liveScheduleReplicant,
    timerDisplayReplicant,
    projector,
  };
};

const cell = <T>(initial: T | undefined): ReplicantValueStore<T> & ReplicantChangeSource<T> => {
  const value: MutableRef<T | undefined> = { current: initial };
  const listeners: MutableRef<readonly ((next: T | undefined) => void)[]> = { current: [] };
  return {
    get value(): T | undefined { return value.current; },
    set value(next) {
      // eslint-disable-next-line functional/immutable-data -- テスト用 Replicant の書込
      value.current = next;
      listeners.current.forEach((listener) => { listener(next); });
    },
    on: (_event, listener): void => {
      // eslint-disable-next-line functional/immutable-data -- テスト用購読
      listeners.current = [...listeners.current, listener];
    },
    off: (_event, listener): void => {
      // eslint-disable-next-line functional/immutable-data -- テスト用購読解除
      listeners.current = listeners.current.filter((entry) => entry !== listener);
    },
  };
};

describe('入力変更による即時射影', () => {
  it('現在ゲームと Run の変更を即時反映し、停止後は反映しない', () => {
    const active = cell<ActiveRunDTO>({ run: buildNotStartedRunDTO('next') });
    const live = cell<LiveScheduleDTO>(buildLiveSchedule([{ gameId: 'old', status: 'current' }]));
    const display: ReplicantValueStore<TimerDisplayDTO> = {
      value: { gameId: 'old', elapsedSeconds: 5, status: 'finished' },
    };
    using projector = createTimerDisplayProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      activeRunReplicant: active,
      liveScheduleReplicant: live,
      runRepository: new RunReplicantRepository(active, NOOP_ERROR_REPORTER),
      timerDisplayReplicant: display,
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
      dateNow: () => NOW_ISO_AT_10S,
    });
    projector.start();
    // eslint-disable-next-line functional/immutable-data -- テスト用 Replicant の書込
    live.value = buildLiveSchedule([{ gameId: 'next', status: 'current' }]);
    expect(display.value).toEqual({ gameId: 'next', elapsedSeconds: 0, status: 'notStarted' });
    // eslint-disable-next-line functional/immutable-data -- テスト用 Replicant の書込
    active.value = { run: buildRunningRunDTO('next') };
    expect(display.value).toEqual({ gameId: 'next', elapsedSeconds: 10, status: 'running' });
    projector.stop();
    // eslint-disable-next-line functional/immutable-data -- テスト用 Replicant の書込
    active.value = { run: buildNotStartedRunDTO('next') };
    // eslint-disable-next-line functional/immutable-data -- テスト用 Replicant の書込
    live.value = buildLiveSchedule([]);
    expect(display.value).toEqual({ gameId: 'next', elapsedSeconds: 10, status: 'running' });
  });
});

describe('createTimerDisplayProjector', () => {
  describe('start / stop と setInterval/clearInterval の疎通', () => {
    it('start() で setInterval(コールバック, 1000ms) が登録される', () => {
      const setIntervalSpy = vi.fn();
      const clearIntervalSpy = vi.fn();
      const activeRunReplicant = cell<ActiveRunDTO>({ run: null });
      const liveScheduleReplicant = cell<LiveScheduleDTO>({ entries: [] });
      const runRepository = new RunReplicantRepository(activeRunReplicant, NOOP_ERROR_REPORTER);
      const timerDisplayReplicant: ReplicantValueStore<TimerDisplayDTO> = {
        value: undefined,
      };

      const projector = createTimerDisplayProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        activeRunReplicant,
        liveScheduleReplicant,
        runRepository,
        timerDisplayReplicant,
        setInterval: setIntervalSpy,
        clearInterval: clearIntervalSpy,
        dateNow: () => NOW_ISO_AT_10S,
      });
      projector.start();

      expect(setIntervalSpy).toHaveBeenCalledTimes(1);
      expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), 1000);
    });

    it('stop() で clearInterval(handle) が呼ばれる', () => {
      const setIntervalSpy = vi.fn().mockReturnValue('handle-1');
      const clearIntervalSpy = vi.fn();
      const activeRunReplicant = cell<ActiveRunDTO>({ run: null });
      const liveScheduleReplicant = cell<LiveScheduleDTO>({ entries: [] });
      const runRepository = new RunReplicantRepository(activeRunReplicant, NOOP_ERROR_REPORTER);
      const timerDisplayReplicant: ReplicantValueStore<TimerDisplayDTO> = {
        value: undefined,
      };

      const projector = createTimerDisplayProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        activeRunReplicant,
        liveScheduleReplicant,
        runRepository,
        timerDisplayReplicant,
        setInterval: setIntervalSpy,
        clearInterval: clearIntervalSpy,
        dateNow: () => NOW_ISO_AT_10S,
      });
      projector.start();
      projector.stop();

      expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
      expect(clearIntervalSpy).toHaveBeenCalledWith('handle-1');
    });

    it('二重 stop() の二回目は clearInterval を再度呼ばない(no-op 防御)', () => {
      const setIntervalSpy = vi.fn().mockReturnValue('handle-1');
      const clearIntervalSpy = vi.fn();
      const activeRunReplicant = cell<ActiveRunDTO>({ run: null });
      const liveScheduleReplicant = cell<LiveScheduleDTO>({ entries: [] });
      const runRepository = new RunReplicantRepository(activeRunReplicant, NOOP_ERROR_REPORTER);
      const timerDisplayReplicant: ReplicantValueStore<TimerDisplayDTO> = {
        value: undefined,
      };

      const projector = createTimerDisplayProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        activeRunReplicant,
        liveScheduleReplicant,
        runRepository,
        timerDisplayReplicant,
        setInterval: setIntervalSpy,
        clearInterval: clearIntervalSpy,
        dateNow: () => NOW_ISO_AT_10S,
      });
      projector.start();
      projector.stop();
      projector.stop();

      expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
    });

    it('多重 start() は前ハンドルを clearInterval してから再起動する', () => {
      const setIntervalSpy = vi
        .fn()
        .mockReturnValueOnce('handle-1')
        .mockReturnValueOnce('handle-2');
      const clearIntervalSpy = vi.fn();
      const activeRunReplicant = cell<ActiveRunDTO>({ run: null });
      const liveScheduleReplicant = cell<LiveScheduleDTO>({ entries: [] });
      const runRepository = new RunReplicantRepository(activeRunReplicant, NOOP_ERROR_REPORTER);
      const timerDisplayReplicant: ReplicantValueStore<TimerDisplayDTO> = {
        value: undefined,
      };

      const projector = createTimerDisplayProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        activeRunReplicant,
        liveScheduleReplicant,
        runRepository,
        timerDisplayReplicant,
        setInterval: setIntervalSpy,
        clearInterval: clearIntervalSpy,
        dateNow: () => NOW_ISO_AT_10S,
      });
      projector.start();
      projector.start();

      expect(setIntervalSpy).toHaveBeenCalledTimes(2);
      expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
      expect(clearIntervalSpy).toHaveBeenCalledWith('handle-1');
    });
  });

  describe('Symbol.dispose による自動 stop', () => {
    it('using スコープを抜けると Symbol.dispose=stop が呼ばれ clearInterval が走る', () => {
      const setIntervalSpy = vi.fn().mockReturnValue('handle-dispose');
      const clearIntervalSpy = vi.fn();
      const activeRunReplicant = cell<ActiveRunDTO>({ run: null });
      const liveScheduleReplicant = cell<LiveScheduleDTO>({ entries: [] });
      const runRepository = new RunReplicantRepository(activeRunReplicant, NOOP_ERROR_REPORTER);
      const timerDisplayReplicant: ReplicantValueStore<TimerDisplayDTO> = {
        value: undefined,
      };

      // using ブロックで自動 dispose を観察する(TypeScript 5.2+ explicit resource management)。
      // ブロック退出時に Symbol.dispose が呼ばれ、stop と同等の clearInterval が走る。
      {
        using projector = createTimerDisplayProjector({
          errorReporter: NOOP_ERROR_REPORTER,
          activeRunReplicant,
          liveScheduleReplicant,
          runRepository,
          timerDisplayReplicant,
          setInterval: setIntervalSpy,
          clearInterval: clearIntervalSpy,
          dateNow: () => NOW_ISO_AT_10S,
        });
        projector.start();
        expect(setIntervalSpy).toHaveBeenCalledTimes(1);
        // 退出直前は clearInterval 未呼出。
        expect(clearIntervalSpy).not.toHaveBeenCalled();
      }
      // 退出後は dispose=stop により clearInterval が 1 回呼ばれる。
      expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
      expect(clearIntervalSpy).toHaveBeenCalledWith('handle-dispose');
    });

    it('Symbol.dispose の複数回呼び出しでも stop は一度だけ実行する', () => {
      const setIntervalSpy = vi.fn().mockReturnValue('handle-1');
      const clearIntervalSpy = vi.fn();
      const activeRunReplicant = cell<ActiveRunDTO>({ run: null });
      const liveScheduleReplicant = cell<LiveScheduleDTO>({ entries: [] });
      const runRepository = new RunReplicantRepository(activeRunReplicant, NOOP_ERROR_REPORTER);
      const timerDisplayReplicant: ReplicantValueStore<TimerDisplayDTO> = {
        value: undefined,
      };

      const projector = createTimerDisplayProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        activeRunReplicant,
        liveScheduleReplicant,
        runRepository,
        timerDisplayReplicant,
        setInterval: setIntervalSpy,
        clearInterval: clearIntervalSpy,
        dateNow: () => NOW_ISO_AT_10S,
      });

      projector.start();
      projector[Symbol.dispose]();
      projector[Symbol.dispose]();
      projector.stop();
      expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('1 tick(1 秒)毎の射影シナリオ(fake timers)', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('activeRun の value=undefined(未宣言)時は timerDisplay を初期値で書き出す', () => {
      const fixture = buildFixture({
        activeRun: undefined,
        dateNow: () => NOW_ISO_AT_10S,
      });
      fixture.projector.start();
      vi.advanceTimersByTime(1000);

      expect(fixture.timerDisplayReplicant.value).toEqual({
        gameId: null,
        elapsedSeconds: 0,
        status: 'notStarted',
      });
    });

    it('activeRun.run=null(走無し)時は timerDisplay を初期値で書き出す', () => {
      const fixture = buildFixture({
        activeRun: { run: null },
        dateNow: () => NOW_ISO_AT_10S,
      });
      fixture.projector.start();
      vi.advanceTimersByTime(1000);

      expect(fixture.timerDisplayReplicant.value).toEqual({
        gameId: null,
        elapsedSeconds: 0,
        status: 'notStarted',
      });
    });

    it('現在ゲームがなくなったら完走時の経過秒を消し既定の表示へ戻す', () => {
      // 模した残骸を timerDisplay Replicant に置き、current 不在 (activeRun.run=null) で
      // 周期 tick が走った瞬間に DEFAULT_DISPLAY で完全に上書きされる(残骸が露出しない)ことを担保する。
      const fixture = buildFixture({
        activeRun: { run: null },
        dateNow: () => NOW_ISO_AT_10S,
      });
      // eslint-disable-next-line functional/immutable-data -- 残骸状態を擬似的に注入する test 都合の事前条件
      fixture.timerDisplayReplicant.value = {
        gameId: 'game-prev',
        elapsedSeconds: 51,
        status: 'finished',
      };
      fixture.projector.start();
      vi.advanceTimersByTime(1000);

      expect(fixture.timerDisplayReplicant.value).toEqual({
        gameId: null,
        elapsedSeconds: 0,
        status: 'notStarted',
      });
    });

    it('activeRun.run.gameId が空文字のとき timerDisplay を DEFAULT_DISPLAY にリセットする(current 不在シグナル)', () => {
      // activeRun.run が残っていても gameId が空文字なら「対象ゲーム未設定」を意味するため、
      // 残骸を保持せず DEFAULT_DISPLAY で上書きする(dashboard の「(対象ゲーム未設定) --:-- 未開始」と整合)。
      const emptyGameIdRun: RunDTO = {
        ...buildFinishedRunDTO('game-prev'),
        gameId: '',
      };
      const fixture = buildFixture({
        activeRun: { run: emptyGameIdRun },
        dateNow: () => NOW_ISO_AT_10S,
      });
      fixture.projector.start();
      vi.advanceTimersByTime(1000);

      expect(fixture.timerDisplayReplicant.value).toEqual({
        gameId: null,
        elapsedSeconds: 0,
        status: 'notStarted',
      });
    });

    it('activeRun.run=notStarted の場合は elapsedSeconds=0・status=notStarted・gameId 付きで書き出す', () => {
      const fixture = buildFixture({
        activeRun: { run: buildNotStartedRunDTO('game-1') },
        dateNow: () => NOW_ISO_AT_10S,
      });
      fixture.projector.start();
      vi.advanceTimersByTime(1000);

      expect(fixture.timerDisplayReplicant.value).toEqual({
        gameId: 'game-1',
        elapsedSeconds: 0,
        status: 'notStarted',
      });
    });

    it('activeRun.run=running の場合は now-anchor の整数秒経過と status=running を書き出す', () => {
      const fixture = buildFixture({
        activeRun: { run: buildRunningRunDTO('game-1') },
        dateNow: () => NOW_ISO_AT_10S,
      });
      fixture.projector.start();
      vi.advanceTimersByTime(1000);

      // anchor=10:00:00 / now=10:00:10 → 10 秒経過。
      expect(fixture.timerDisplayReplicant.value).toEqual({
        gameId: 'game-1',
        elapsedSeconds: 10,
        status: 'running',
      });
    });

    it('activeRun.run=paused の場合は lastPausedAt-anchor で経過が凍結(now が進んでも変わらない)・status=paused を書き出す', () => {
      const fixture = buildFixture({
        activeRun: { run: buildPausedRunDTO('game-1') },
        dateNow: () => NOW_ISO_AT_10S,
      });
      fixture.projector.start();
      vi.advanceTimersByTime(1000);

      // lastPausedAt=10:00:05 / anchor=10:00:00 → 5 秒で凍結。now=10:00:10 でも 5 秒のまま。
      expect(fixture.timerDisplayReplicant.value).toEqual({
        gameId: 'game-1',
        elapsedSeconds: 5,
        status: 'paused',
      });
    });

    it('完走済みの Run は finished と確定した経過秒を射影する', () => {
      const fixture = buildFixture({
        activeRun: { run: buildFinishedRunDTO('game-1') },
        dateNow: () => NOW_ISO_AT_10S,
      });
      fixture.projector.start();
      vi.advanceTimersByTime(1000);

      // projector は domain の戻り値をそのまま射影する責務に留まる。
      expect(fixture.timerDisplayReplicant.value).toEqual({
        gameId: 'game-1',
        elapsedSeconds: 5,
        status: 'finished',
      });
    });

    it('複数 tick(running)で dateNow の進行ごとに elapsedSeconds が更新される', () => {
      const dateNow = vi
        .fn<() => string>()
        .mockReturnValueOnce('2026-06-21T10:00:10.000Z')
        .mockReturnValueOnce('2026-06-21T10:00:11.000Z')
        .mockReturnValueOnce('2026-06-21T10:00:12.000Z');
      const fixture = buildFixture({
        activeRun: { run: buildRunningRunDTO('game-1') },
        dateNow,
      });
      fixture.projector.start();

      vi.advanceTimersByTime(1000);
      expect(fixture.timerDisplayReplicant.value?.elapsedSeconds).toBe(10);
      vi.advanceTimersByTime(1000);
      expect(fixture.timerDisplayReplicant.value?.elapsedSeconds).toBe(11);
      vi.advanceTimersByTime(1000);
      expect(fixture.timerDisplayReplicant.value?.elapsedSeconds).toBe(12);
    });

    it('stop() 後の tick は射影が走らない(タイマー停止)', () => {
      const dateNow = vi.fn<() => string>().mockReturnValue(NOW_ISO_AT_10S);
      const fixture = buildFixture({
        activeRun: { run: buildRunningRunDTO('game-1') },
        dateNow,
      });
      fixture.projector.start();
      vi.advanceTimersByTime(1000);
      expect(dateNow).toHaveBeenCalledTimes(1);

      fixture.projector.stop();
      vi.advanceTimersByTime(5000);
      // stop 後は tick が呼ばれず dateNow も追加で呼ばれない。
      expect(dateNow).toHaveBeenCalledTimes(1);
    });
  });

  describe('異常系(ログのみ・SSOT 維持)', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('dateNow が ISO 8601 でないとき logger.warn を呼び timerDisplay は書き換えない', () => {
      const warn = vi.fn();
      const activeRunReplicant = cell<ActiveRunDTO>({ run: buildRunningRunDTO('game-1') });
      const liveScheduleReplicant = cell<LiveScheduleDTO>({ entries: [] });
      const runRepository = new RunReplicantRepository(activeRunReplicant, NOOP_ERROR_REPORTER);
      const timerDisplayReplicant: ReplicantValueStore<TimerDisplayDTO> = {
        value: undefined,
      };

      const projector = createTimerDisplayProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        activeRunReplicant,
        liveScheduleReplicant,
        runRepository,
        timerDisplayReplicant,
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow: () => 'not-iso',
        logger: { warn },
      });
      projector.start();
      vi.advanceTimersByTime(1000);

      expect(warn).toHaveBeenCalledTimes(1);
      expect(timerDisplayReplicant.value).toBeUndefined();
    });

    it('周期 tick 中に想定外例外が発生してもプロセスを落とさず logger.warn で継続する', () => {
      // dateNow が生の例外を投げる状況を模す(handled な Result.err ではない)。tick に try/catch が
      // 無いと setInterval コールバックの例外が uncaughtException になりプロセスが落ちる。
      const warn = vi.fn();
      const activeRunReplicant = cell<ActiveRunDTO>({ run: buildRunningRunDTO('game-1') });
      const liveScheduleReplicant = cell<LiveScheduleDTO>({ entries: [] });
      const runRepository = new RunReplicantRepository(activeRunReplicant, NOOP_ERROR_REPORTER);
      const timerDisplayReplicant: ReplicantValueStore<TimerDisplayDTO> = {
        value: undefined,
      };

      const projector = createTimerDisplayProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        activeRunReplicant,
        liveScheduleReplicant,
        runRepository,
        timerDisplayReplicant,
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow: () => {
          throw new Error('想定外の例外');
        },
        logger: { warn },
      });
      projector.start();

      expect(() => vi.advanceTimersByTime(1000)).not.toThrow();
      expect(warn).toHaveBeenCalledTimes(1);
    });
  });

  describe('closing(走者完走後の枠継続)中の DEFAULT_DISPLAY 倒し抑止 (lock-in)', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    // 「走者完走後 (closing 状態) に currentGameId / elapsedSeconds が消える」配信観測バグの再発防止。
    // - activeRun.run が null でも LiveSchedule.entries に closing が居れば timerDisplay は前回値を保持する。
    // - activeRun.run が null かつ active(current/closing)が居ない場合のみ DEFAULT_DISPLAY に倒す。

    it('activeRun.run=null だが LiveSchedule.entries に closing(枠継続)が残っているときは前回 timerDisplay を維持する', () => {
      // 走者完走で activeRun が一時欠落しても枠継続(closing)中は完走 elapsed/gameId/status を保持する。
      // 倒してしまうと dashboard 表示が「(対象ゲーム未設定) --:-- 停止」に化けて完走タイムが消える。
      const fixture = buildFixture({
        activeRun: { run: null },
        liveSchedule: buildLiveSchedule([
          { gameId: 'game-prev', status: 'closing' },
          { gameId: 'game-next', status: 'scheduled' },
        ]),
        dateNow: () => NOW_ISO_AT_10S,
      });
      // eslint-disable-next-line functional/immutable-data -- 残骸状態を擬似的に注入する test 都合の事前条件
      fixture.timerDisplayReplicant.value = {
        gameId: 'game-prev',
        elapsedSeconds: 51,
        status: 'finished',
      };
      fixture.projector.start();
      vi.advanceTimersByTime(1000);

      expect(fixture.timerDisplayReplicant.value).toEqual({
        gameId: 'game-prev',
        elapsedSeconds: 51,
        status: 'finished',
      });
    });

    it('activeRun.run=null かつ LiveSchedule.entries に active(current/closing)が居ないときは DEFAULT_DISPLAY で完全停止に倒す', () => {
      // 完全停止 (走の合間 / 全 finished/cancelled) は前回 timerDisplay を倒して「次へ進める」誘導に揃える。
      const fixture = buildFixture({
        activeRun: { run: null },
        liveSchedule: buildLiveSchedule([
          { gameId: 'game-prev', status: 'finished' },
          { gameId: 'game-next', status: 'scheduled' },
        ]),
        dateNow: () => NOW_ISO_AT_10S,
      });
      // eslint-disable-next-line functional/immutable-data -- 残骸状態を擬似的に注入する test 都合の事前条件
      fixture.timerDisplayReplicant.value = {
        gameId: 'game-prev',
        elapsedSeconds: 51,
        status: 'finished',
      };
      fixture.projector.start();
      vi.advanceTimersByTime(1000);

      expect(fixture.timerDisplayReplicant.value).toEqual({
        gameId: null,
        elapsedSeconds: 0,
        status: 'notStarted',
      });
    });

    it('activeRun.run.gameId 空文字 + closing 残存時も前回 timerDisplay を維持する(closing の方が優先)', () => {
      // gameId 空のセンチネル状態でも closing が居れば「枠継続中」のため timerDisplay を倒さない。
      const emptyGameIdRun: RunDTO = {
        ...buildFinishedRunDTO('game-prev'),
        gameId: '',
      };
      const fixture = buildFixture({
        activeRun: { run: emptyGameIdRun },
        liveSchedule: buildLiveSchedule([
          { gameId: 'game-prev', status: 'closing' },
        ]),
        dateNow: () => NOW_ISO_AT_10S,
      });
      // eslint-disable-next-line functional/immutable-data -- 残骸状態を擬似的に注入する test 都合の事前条件
      fixture.timerDisplayReplicant.value = {
        gameId: 'game-prev',
        elapsedSeconds: 51,
        status: 'finished',
      };
      fixture.projector.start();
      vi.advanceTimersByTime(1000);

      expect(fixture.timerDisplayReplicant.value).toEqual({
        gameId: 'game-prev',
        elapsedSeconds: 51,
        status: 'finished',
      });
    });
  });
});
