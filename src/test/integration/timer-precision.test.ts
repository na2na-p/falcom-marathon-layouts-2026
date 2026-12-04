// タイマー精度検証 結合テスト。
// 仕様: 表示の最小単位は 1 秒(秒未満は表示しない)・毎秒更新・
// 連続稼働中も表示秒が実経過時間から乖離しない(厳密な ms 精度は設けない)。
//
// 検証範囲: Run.elapsedAt(now) の累積誤差なしと、毎秒射影 (timerDisplayProjector) の整合性。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ActiveRunDTO, TimerDisplayDTO } from '@/application/run-observation-contract';
import { createTimerDisplayProjector } from '@/bundle/extension/timer-display-projector';
import { createGameId, type GameId } from '@/domain/game/game-id';
import {
  createPerformerId,
  type PerformerId,
} from '@/domain/performer/performer-id';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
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

// ── VO 構築ヘルパ (テスト前提崩れは打ち切り) ───────────────────────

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

// ── 基準時刻定数 ───────────────────────────────────────────────────

// テスト全体で参照する固定のアンカー時刻。UTC で +5h/+36h を計算しやすいよう日付を選定。
const ANCHOR_ISO = '2026-06-21T10:00:00.000Z';
const ANCHOR_MS = new Date(ANCHOR_ISO).getTime();

// 5 時間 = 配信長(連続稼働)。
const FIVE_HOURS_SECONDS = 5 * 3600;
// 36 時間 = 最大持続時間。
const THIRTY_SIX_HOURS_SECONDS = 36 * 3600;
// 1 時間(pause 期間として使用)。
const ONE_HOUR_SECONDS = 3600;

// ms 加算した ANCHOR からの WallClockTime ISO 文字列を作る (small helper)。
const isoAfterMs = (deltaMs: number): string =>
  new Date(ANCHOR_MS + deltaMs).toISOString();

// 秒加算した ANCHOR からの WallClockTime を作る。
const wallClockAfterSeconds = (seconds: number): WallClockTime =>
  buildWallClockTime(isoAfterMs(seconds * 1000));

// ── Run/Projector 構築ヘルパ ───────────────────────────────────────

// running 状態の Run を ANCHOR_ISO で start して返す (走者 1 名固定)。
const buildRunningRun = (gameId = 'game-precision'): Run => {
  const created = Run.create(buildGameId(gameId), [buildPerformerId('p-1')]);
  if (!isOk(created)) throw new Error('テスト前提崩れ: Run.create 失敗');
  const started = created.data.start(buildWallClockTime(ANCHOR_ISO));
  if (!isOk(started)) throw new Error('テスト前提崩れ: Run.start 失敗');
  return started.data;
};

// timerDisplay projector を fake timers と DI 経由 dateNow で組み立てる。
// dateNow は呼出ごとに「現在 (fake) 時刻」を ISO で返す関数を渡す。
const buildProjectorFixture = (params: {
  readonly run: Run;
  readonly dateNow: () => string;
}): {
  readonly timerDisplayReplicant: ReplicantValueStore<TimerDisplayDTO>;
  readonly projector: ReturnType<typeof createTimerDisplayProjector>;
} => {
  const activeRunReplicant: ReplicantValueStore<ActiveRunDTO> & ReplicantChangeSource<ActiveRunDTO> = {
    value: { run: params.run.toSnapshot() },
    on: () => undefined,
    off: () => undefined,
  };
  // active(current/closing)判定の源泉。本テストの関心は経過秒計算精度のため最小構成で足る。
  const liveScheduleReplicant: ReplicantValueStore<LiveScheduleDTO> & ReplicantChangeSource<LiveScheduleDTO> = {
    value: { entries: [] },
    on: () => undefined,
    off: () => undefined,
  };
  const runRepository = new RunReplicantRepository(activeRunReplicant, NOOP_ERROR_REPORTER);
  const timerDisplayReplicant: ReplicantValueStore<TimerDisplayDTO> = {
    value: undefined,
  };
  // fake timers 下では globalThis.setInterval/clearInterval が差し替えられているためそのまま委譲する。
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
  return { timerDisplayReplicant, projector };
};

// ── テスト本体 ─────────────────────────────────────────────────────

describe('タイマー精度検証 結合テスト', () => {
  describe('シナリオ1: 長時間 simulation で累積誤差なし', () => {
    it('5 時間(配信長)経過時点で Run.elapsedAt(now) が 18000 秒(=5*3600)に一致する', () => {
      const run = buildRunningRun();
      const now = wallClockAfterSeconds(FIVE_HOURS_SECONDS);
      expect(run.elapsedAt(now)).toBe(FIVE_HOURS_SECONDS);
    });

    it('36 時間(最大持続)経過時点で Run.elapsedAt(now) が 129600 秒(=36*3600)に一致する', () => {
      const run = buildRunningRun();
      const now = wallClockAfterSeconds(THIRTY_SIX_HOURS_SECONDS);
      expect(run.elapsedAt(now)).toBe(THIRTY_SIX_HOURS_SECONDS);
    });

    it(
      '5 時間 simulation で timerDisplay 射影が 1 時間境界ごとに正確な elapsedSeconds を書き出す',
      () => {
        // 1 時間境界(1h/2h/3h/4h/5h)で値を取り出して累積誤差なしを確認する。
        // 全 18000 tick の個別検証はコスト過大なため境界サンプリングで代用する。
        const dateNow = (): string => isoAfterMs(Date.now() - ANCHOR_MS);
        // fake clock 起点を ANCHOR_ISO に固定する。
        vi.setSystemTime(new Date(ANCHOR_ISO));

        const fixture = buildProjectorFixture({
          run: buildRunningRun(),
          dateNow,
        });
        fixture.projector.start();

        const checkpoints = [1, 2, 3, 4, 5] as const satisfies readonly number[];
        checkpoints.forEach((hour) => {
          // 各時間境界まで 1 時間分の fake 時間を進める (3600 tick callback が発火する)。
          vi.advanceTimersByTime(ONE_HOUR_SECONDS * 1000);
          expect(fixture.timerDisplayReplicant.value?.elapsedSeconds).toBe(
            hour * ONE_HOUR_SECONDS,
          );
          expect(fixture.timerDisplayReplicant.value?.status).toBe('running');
        });

        fixture.projector.stop();
      },
      30000,
    );
  });

  describe('シナリオ2: setInterval drift 耐性 (dateNow ベース計算)', () => {
    it('setInterval callback が 1 回ぶん遅延しても次回 tick で dateNow ベースの elapsedSeconds に追従する', () => {
      // advanceTimersByTime だけで進めると tick が間隔どおり発火し、tick 回数を数えるだけの実装でも通ってしまう。
      const dateNow = (): string => isoAfterMs(Date.now() - ANCHOR_MS);
      vi.setSystemTime(new Date(ANCHOR_ISO));

      const fixture = buildProjectorFixture({
        run: buildRunningRun(),
        dateNow,
      });
      fixture.projector.start();

      vi.setSystemTime(new Date(ANCHOR_MS + 2000));
      vi.advanceTimersByTime(1000);
      expect(fixture.timerDisplayReplicant.value?.elapsedSeconds).toBe(3);

      vi.setSystemTime(new Date(ANCHOR_MS + 4000));
      vi.advanceTimersByTime(1000);
      expect(fixture.timerDisplayReplicant.value?.elapsedSeconds).toBe(5);

      fixture.projector.stop();
    });

  });

  describe('シナリオ3: 整数秒の境界(秒未満切捨て・表示最小単位)', () => {
    it('1.5 秒経過時点で elapsedAt(now) が 1 秒(秒未満切捨て)を返す', () => {
      const run = buildRunningRun();
      // 1.5 秒 = 1500ms。floor((1500ms)/1000) = 1。
      const now = buildWallClockTime(isoAfterMs(1500));
      expect(run.elapsedAt(now)).toBe(1);
    });

    it('2.0 秒経過時点で elapsedAt(now) が 2 秒(秒境界通過)を返す', () => {
      const run = buildRunningRun();
      const now = buildWallClockTime(isoAfterMs(2000));
      expect(run.elapsedAt(now)).toBe(2);
    });

    it('0.999 秒経過時点で elapsedAt(now) が 0 秒(秒境界直前は切捨て)を返す', () => {
      const run = buildRunningRun();
      const now = buildWallClockTime(isoAfterMs(999));
      expect(run.elapsedAt(now)).toBe(0);
    });
  });

  describe('シナリオ4: pause 中の経過凍結 (1 時間 pause で累積加算が正確)', () => {
    it('10 秒経過時点で pause → 1 時間 fake 進行 → resume → さらに 5 秒で累計 15 秒の elapsedAt を返す', () => {
      // (1) start: anchor=ANCHOR_ISO で running。
      const started = buildRunningRun();

      // (2) 10 秒経過時点で pause (単走のため走者ごとの pauseRunner で構築)。
      const pausedAtIso = isoAfterMs(10 * 1000);
      const pausedResult = started.pauseRunner(
        buildPerformerId('p-1'),
        buildWallClockTime(pausedAtIso),
      );
      if (!isOk(pausedResult)) throw new Error('テスト前提崩れ: Run.pauseRunner 失敗');
      const paused = pausedResult.data;

      // 検証: pause 中は any な now でも経過は 10 秒に凍結 (lastPausedAt 参照)。
      // 1 時間後の任意の now を渡しても 10 秒のまま(凍結要件)。
      const duringPauseNow = wallClockAfterSeconds(10 + ONE_HOUR_SECONDS);
      expect(paused.elapsedAt(duringPauseNow)).toBe(10);

      // (3) 10s + 1h 経過時点で resume (= pause 累計 3600 秒加算)。
      const resumedAtIso = isoAfterMs((10 + ONE_HOUR_SECONDS) * 1000);
      const resumedResult = paused.resume(buildWallClockTime(resumedAtIso));
      if (!isOk(resumedResult)) {
        throw new Error('テスト前提崩れ: Run.resume 失敗');
      }
      const resumed = resumedResult.data;

      // (4) resume 直後 (経過 5 秒追加: 10s + 1h + 5s = 3615s wallclock 経過) で elapsedAt = 10 + 5 = 15。
      // raw = 3615 - pausedAccumulation(3600) = 15。
      const afterResumeIso = isoAfterMs((10 + ONE_HOUR_SECONDS + 5) * 1000);
      expect(resumed.elapsedAt(buildWallClockTime(afterResumeIso))).toBe(15);
    });
  });

  describe('保存済み補正値の復元と経過時間への反映', () => {
    it.each([
      { correctionOffsetSeconds: 5, expectedElapsedSeconds: 15 },
      { correctionOffsetSeconds: 2, expectedElapsedSeconds: 12 },
    ])('保存済み補正 +$correctionOffsetSeconds 秒を復元すると、10 秒後の経過は $expectedElapsedSeconds 秒になる', ({
      correctionOffsetSeconds, expectedElapsedSeconds,
    }) => {
      const run = buildRunningRun();
      const restored = Run.reconstruct({ ...run.toSnapshot(), correctionOffsetSeconds });
      if (!isOk(restored)) throw new Error('テスト前提崩れ: Run.reconstruct 失敗');

      const elapsed = restored.data.elapsedAt(wallClockAfterSeconds(10));

      expect(elapsed).toBe(expectedElapsedSeconds);
    });
  });

  // ── fake timers セットアップ (シナリオ1の projector 統合と シナリオ2 で使用) ──

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
});
