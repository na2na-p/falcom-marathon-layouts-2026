import { describe, expect, it } from 'vitest';

import { createGameId, type GameId } from '@/domain/game/game-id';
import {
  createPerformerId,
  type PerformerId,
} from '@/domain/performer/performer-id';
import { computeTimerStatus, Run, type RunDTO } from '@/domain/run/run';
import { isErr, isOk } from '@/domain/shared/result';
import { createDuration, type Duration } from '@/domain/time/duration';
import { createWallClockTime, type WallClockTime } from '@/domain/time/wall-clock-time';

// 検証済み VO を組み立てるテスト前提 (失敗時は前提崩壊として即例外)。
const gameId = (raw: string): GameId => {
  const result = createGameId(raw);
  if (!isOk(result)) throw new Error(`テスト前提の GameId 生成に失敗: ${raw}`);
  return result.data;
};
const performerId = (raw: string): PerformerId => {
  const result = createPerformerId(raw);
  if (!isOk(result)) throw new Error(`テスト前提の PerformerId 生成に失敗: ${raw}`);
  return result.data;
};
const wall = (raw: string): WallClockTime => {
  const result = createWallClockTime(raw);
  if (!isOk(result)) throw new Error(`テスト前提の WallClockTime 生成に失敗: ${raw}`);
  return result.data;
};
const sec = (n: number): Duration => {
  const result = createDuration(n);
  if (!isOk(result)) throw new Error(`テスト前提の Duration 生成に失敗: ${n}`);
  return result.data;
};

const createSingleRun = (): Run => {
  const result = Run.create(gameId('g-1'), [performerId('p-1')]);
  if (!isOk(result)) throw new Error('テスト前提の Run.create に失敗');
  return result.data;
};

const createParallelRun = (): Run => {
  const result = Run.create(gameId('g-1'), [
    performerId('p-1'),
    performerId('p-2'),
  ]);
  if (!isOk(result)) throw new Error('テスト前提の並走 Run.create に失敗');
  return result.data;
};

const T0 = '2026-06-20T13:00:00+09:00';
const T_PLUS_60 = '2026-06-20T13:01:00+09:00';
const T_PLUS_120 = '2026-06-20T13:02:00+09:00';
const T_PLUS_180 = '2026-06-20T13:03:00+09:00';

describe('Run', () => {
  describe('create', () => {
    it('master catalog 由来の runnerIds で走者を自動 populate する', () => {
      const result = Run.create(gameId('g-1'), [
        performerId('p-1'),
        performerId('p-2'),
      ]);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.runnerStates).toHaveLength(2);
      expect(result.data.anchor).toBeUndefined();
      expect(result.data.timerStatus).toBe('notStarted');
      expect(result.data.runnerStates.every((rs) => rs.status === 'notStarted')).toBe(true);
    });

    it('走者 0 人なら VALIDATION', () => {
      const result = Run.create(gameId('g-1'), []);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('走者 PerformerId が重複なら VALIDATION', () => {
      const result = Run.create(gameId('g-1'), [
        performerId('p-1'),
        performerId('p-1'),
      ]);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });

  describe('start', () => {
    it('全走者を notStarted → running に遷移しアンカーを設定する', () => {
      const run = createParallelRun();
      const result = run.start(wall(T0));
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.anchor?.actualStartTime).toBe(T0);
      expect(result.data.timerStatus).toBe('running');
      expect(result.data.runnerStates.every((rs) => rs.status === 'running')).toBe(true);
    });

    it('既に start 済みなら CONFLICT (再 start は restart 経由)', () => {
      const run = createSingleRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error('テスト前提の start に失敗');
      const second = started.data.start(wall(T_PLUS_60));
      expect(isErr(second)).toBe(true);
      if (isErr(second)) expect(second.error.code).toBe('CONFLICT');
    });
  });

  describe('pause / resume', () => {
    it('pause で全 running を paused に・resume で復元 (累計加算)', () => {
      const run = createSingleRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const paused = started.data.pauseRunner(performerId('p-1'), wall(T_PLUS_60));
      if (!isOk(paused)) throw new Error();
      expect(paused.data.timerStatus).toBe('paused');
      const resumed = paused.data.resume(wall(T_PLUS_120));
      if (!isOk(resumed)) throw new Error();
      expect(resumed.data.timerStatus).toBe('running');
      // 60 秒の pause 累計が走者状態に反映される。
      expect(resumed.data.runnerStates[0]?.toSnapshot().pausedAccumulationSeconds).toBe(60);
    });

    it('paused → finished 遷移を許可する', () => {
      const run = createSingleRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const paused = started.data.pauseRunner(performerId('p-1'), wall(T_PLUS_60));
      if (!isOk(paused)) throw new Error();
      const finished = paused.data.finishRunner(performerId('p-1'), wall(T_PLUS_120));
      expect(isOk(finished)).toBe(true);
      if (!isOk(finished)) return;
      expect(finished.data.runnerStates[0]?.status).toBe('finished');
    });
  });

  describe('finishRunner', () => {
    it('走者を running → finished に遷移させる', () => {
      const run = createParallelRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const finished = started.data.finishRunner(performerId('p-1'), wall(T_PLUS_60));
      if (!isOk(finished)) throw new Error();
      const target = finished.data.runnerStates.find((rs) => rs.performerId === 'p-1');
      expect(target?.status).toBe('finished');
      expect(target?.finishTime).toBe(60);
    });

    it('集約に居ない PerformerId なら NOT_FOUND', () => {
      const run = createSingleRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const result = started.data.finishRunner(performerId('unknown'), wall(T_PLUS_60));
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
    });
  });

  describe('forfeitRunner', () => {
    it('reason 付きで走者を forfeit に遷移させる', () => {
      const run = createSingleRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const forfeited = started.data.forfeitRunner(
        performerId('p-1'),
        'リタイア理由',
        wall(T_PLUS_60),
      );
      if (!isOk(forfeited)) throw new Error();
      const target = forfeited.data.runnerStates[0];
      expect(target?.status).toBe('forfeit');
      expect(target?.toSnapshot().forfeitResult?.reason).toBe('リタイア理由');
      expect(target?.finishTime).toBe(60);
    });

    it('paused → forfeit も許可', () => {
      const run = createSingleRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const paused = started.data.pauseRunner(performerId('p-1'), wall(T_PLUS_60));
      if (!isOk(paused)) throw new Error();
      const forfeited = paused.data.forfeitRunner(
        performerId('p-1'),
        '撤退',
        wall(T_PLUS_120),
      );
      expect(isOk(forfeited)).toBe(true);
      if (!isOk(forfeited)) return;
      expect(forfeited.data.runnerStates[0]?.status).toBe('forfeit');
    });

    it.each(['', '   '])('reason が %j でも空文字として forfeit に遷移する', (reason) => {
      const run = createSingleRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const result = started.data.forfeitRunner(
        performerId('p-1'),
        reason,
        wall(T_PLUS_60),
      );
      expect(isOk(result)).toBe(true);
      if (isOk(result)) {
        expect(result.data.runnerStates[0]?.status).toBe('forfeit');
        expect(result.data.runnerStates[0]?.toSnapshot().forfeitResult?.reason).toBe('');
      }
    });

    it('reason が 201 文字なら VALIDATION', () => {
      const run = createSingleRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const result = started.data.forfeitRunner(
        performerId('p-1'),
        'a'.repeat(201),
        wall(T_PLUS_60),
      );
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });

  describe('revertRunner', () => {
    it('finished を running に戻す (finishTime クリア)', () => {
      const run = createSingleRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const finished = started.data.finishRunner(performerId('p-1'), wall(T_PLUS_60));
      if (!isOk(finished)) throw new Error();
      const reverted = finished.data.revertRunner(performerId('p-1'));
      if (!isOk(reverted)) throw new Error();
      expect(reverted.data.runnerStates[0]?.status).toBe('running');
      expect(reverted.data.runnerStates[0]?.finishTime).toBeUndefined();
    });

    it('forfeit を running に戻す (forfeitResult クリア)', () => {
      const run = createSingleRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const forfeited = started.data.forfeitRunner(
        performerId('p-1'),
        'リタイア',
        wall(T_PLUS_60),
      );
      if (!isOk(forfeited)) throw new Error();
      const reverted = forfeited.data.revertRunner(performerId('p-1'));
      if (!isOk(reverted)) throw new Error();
      expect(reverted.data.runnerStates[0]?.status).toBe('running');
      expect(reverted.data.runnerStates[0]?.toSnapshot().forfeitResult).toBeUndefined();
    });
  });

  describe('adjustRunnerFinishTime', () => {
    it('finished の finishTime のみ差し替える (status 不変)', () => {
      const run = createSingleRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const finished = started.data.finishRunner(performerId('p-1'), wall(T_PLUS_60));
      if (!isOk(finished)) throw new Error();
      const adjusted = finished.data.adjustRunnerFinishTime(
        performerId('p-1'),
        sec(75),
      );
      if (!isOk(adjusted)) throw new Error();
      expect(adjusted.data.runnerStates[0]?.finishTime).toBe(75);
      expect(adjusted.data.runnerStates[0]?.status).toBe('finished');
    });
  });

  describe('allRunnersTerminated', () => {
    it('全 finished で true', () => {
      const run = createParallelRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const f1 = started.data.finishRunner(performerId('p-1'), wall(T_PLUS_60));
      if (!isOk(f1)) throw new Error();
      const f2 = f1.data.finishRunner(performerId('p-2'), wall(T_PLUS_120));
      if (!isOk(f2)) throw new Error();
      expect(f2.data.allRunnersTerminated()).toBe(true);
      expect(f2.data.timerStatus).toBe('finished');
    });

    it('finished + forfeit 混在でも true', () => {
      const run = createParallelRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const f1 = started.data.finishRunner(performerId('p-1'), wall(T_PLUS_60));
      if (!isOk(f1)) throw new Error();
      const f2 = f1.data.forfeitRunner(
        performerId('p-2'),
        'リタイア',
        wall(T_PLUS_120),
      );
      if (!isOk(f2)) throw new Error();
      expect(f2.data.allRunnersTerminated()).toBe(true);
      expect(f2.data.timerStatus).toBe('finished');
    });

    it('一部 running のままなら false', () => {
      const run = createParallelRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const partial = started.data.finishRunner(performerId('p-1'), wall(T_PLUS_60));
      if (!isOk(partial)) throw new Error();
      expect(partial.data.allRunnersTerminated()).toBe(false);
      expect(partial.data.timerStatus).toBe('running');
    });
  });

  describe('reset / restart', () => {
    it('reset: 走者状態を notStarted に戻し anchor をクリア', () => {
      const run = createSingleRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const reset = started.data.reset();
      if (!isOk(reset)) throw new Error();
      expect(reset.data.anchor).toBeUndefined();
      expect(reset.data.correctionOffset).toBe(0);
      expect(reset.data.runnerStates.every((rs) => rs.status === 'notStarted')).toBe(true);
    });
  });

  describe('elapsedAt', () => {
    it('per-runner の max を返す (frozen 走者と running 走者の併存)', () => {
      const run = createParallelRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const finished = started.data.finishRunner(performerId('p-1'), wall(T_PLUS_60));
      if (!isOk(finished)) throw new Error();
      // T+120 時点で p-1 は finishTime=60 frozen、p-2 は 120 秒経過 → max=120。
      const elapsed = finished.data.elapsedAt(wall(T_PLUS_120));
      expect(elapsed).toBe(120);
    });

    it('アンカー未生成なら 0', () => {
      const run = createSingleRun();
      expect(run.elapsedAt(wall(T0))).toBe(0);
    });
  });

  describe('toCompletionResult', () => {
    it('hasAnchor=true で finished 走者のみ runnerResults に投影 (forfeit は除外)', () => {
      const run = createParallelRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const f1 = started.data.finishRunner(performerId('p-1'), wall(T_PLUS_60));
      if (!isOk(f1)) throw new Error();
      const f2 = f1.data.forfeitRunner(
        performerId('p-2'),
        'リタイア',
        wall(T_PLUS_120),
      );
      if (!isOk(f2)) throw new Error();
      const completion = f2.data.toCompletionResult(wall(T_PLUS_180));
      expect(completion.hasAnchor).toBe(true);
      expect(completion.runnerResults).toHaveLength(1);
      expect(completion.runnerResults?.[0]?.performerId).toBe('p-1');
    });
  });

  describe('toSnapshot / reconstruct', () => {
    it('roundtrip で同一 DTO を再現する', () => {
      const run = createSingleRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error();
      const dto = started.data.toSnapshot();
      const restored = Run.reconstruct(dto);
      if (!isOk(restored)) throw new Error();
      expect(restored.data.toSnapshot()).toEqual(dto);
    });
  });
});

describe('computeTimerStatus (helper)', () => {
  const baseDTO = (
    statuses: readonly ('notStarted' | 'running' | 'paused' | 'finished' | 'forfeit')[],
    hasAnchor: boolean,
  ): Pick<RunDTO, 'anchor' | 'runnerStates'> => ({
    ...(hasAnchor ? { anchor: { actualStartTime: T0 } } : {}),
    runnerStates: statuses.map((status, i) => ({
      performerId: `p-${i}`,
      status,
      pausedAccumulationSeconds: 0,
    })),
  });

  it('anchor 未設定なら notStarted', () => {
    expect(computeTimerStatus(baseDTO(['running'], false))).toBe('notStarted');
    expect(computeTimerStatus(baseDTO(['notStarted', 'notStarted'], false))).toBe('notStarted');
  });

  it('全 notStarted なら notStarted', () => {
    expect(computeTimerStatus(baseDTO(['notStarted', 'notStarted'], true))).toBe('notStarted');
  });

  it('1 人でも running なら running', () => {
    expect(computeTimerStatus(baseDTO(['paused', 'running'], true))).toBe('running');
    expect(computeTimerStatus(baseDTO(['finished', 'running'], true))).toBe('running');
    expect(computeTimerStatus(baseDTO(['notStarted', 'running'], true))).toBe('running');
  });

  it('全 paused なら paused', () => {
    expect(computeTimerStatus(baseDTO(['paused', 'paused'], true))).toBe('paused');
  });

  it('全 terminated (finished / forfeit) なら finished', () => {
    expect(computeTimerStatus(baseDTO(['finished', 'finished'], true))).toBe('finished');
    expect(computeTimerStatus(baseDTO(['forfeit', 'forfeit'], true))).toBe('finished');
    expect(computeTimerStatus(baseDTO(['finished', 'forfeit'], true))).toBe('finished');
  });

  it('terminated と notStarted の混在 (running / paused なし) なら paused', () => {
    expect(computeTimerStatus(baseDTO(['finished', 'notStarted'], true))).toBe('paused');
    expect(computeTimerStatus(baseDTO(['forfeit', 'notStarted'], true))).toBe('paused');
    expect(computeTimerStatus(baseDTO(['finished', 'forfeit', 'notStarted'], true))).toBe('paused');
  });

  it('terminated と paused の混在なら paused', () => {
    expect(computeTimerStatus(baseDTO(['finished', 'paused'], true))).toBe('paused');
    expect(computeTimerStatus(baseDTO(['forfeit', 'paused'], true))).toBe('paused');
  });
});

describe('Run / per-runner startRunner / pauseRunner / resumeRunner', () => {
  describe('startRunner', () => {
    it('アンカー未設定なら本走者の Start 時刻でアンカーを生成し当該走者を running に遷移させる', () => {
      const run = createParallelRun();
      const result = run.startRunner(performerId('p-1'), wall(T0));
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.anchor?.actualStartTime).toBe(T0);
      const p1 = result.data.runnerStates.find((rs) => rs.performerId === performerId('p-1'));
      const p2 = result.data.runnerStates.find((rs) => rs.performerId === performerId('p-2'));
      expect(p1?.status).toBe('running');
      // 他走者は影響を受けない (per-runner 操作の負保証)。
      expect(p2?.status).toBe('notStarted');
    });

    it('アンカー設定済みなら当該走者のみ遷移しアンカーは維持する', () => {
      const run = createParallelRun();
      const started = run.startRunner(performerId('p-1'), wall(T0));
      if (!isOk(started)) throw new Error('テスト前提崩れ: startRunner');
      const result = started.data.startRunner(performerId('p-2'), wall(T_PLUS_60));
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.anchor?.actualStartTime).toBe(T0);
      expect(result.data.runnerStates.map(({ status }) => status)).toEqual(['running', 'running']);
      expect(result.data.runnerStates[0]).toEqual(started.data.runnerStates[0]);
    });

    it('一斉開始済みの走者を個別開始すると CONFLICT を返す', () => {
      const started = createParallelRun().start(wall(T0));
      if (!isOk(started)) throw new Error('テスト前提崩れ: start');
      const result = started.data.startRunner(performerId('p-1'), wall(T_PLUS_60));
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('CONFLICT');
    });

    it('走者が存在しなければ NOT_FOUND', () => {
      const run = createSingleRun();
      const result = run.startRunner(performerId('p-X'), wall(T0));
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('NOT_FOUND');
    });

    it('片方のみ起動して完走させ他方が未起動のままなら timerStatus は paused', () => {
      const run = createParallelRun();
      const started = run.startRunner(performerId('p-1'), wall(T0));
      if (!isOk(started)) throw new Error('テスト前提崩れ: startRunner');
      const finished = started.data.finishRunner(performerId('p-1'), wall(T_PLUS_60));
      if (!isOk(finished)) throw new Error('テスト前提崩れ: finishRunner');
      expect(finished.data.timerStatus).toBe('paused');
    });
  });

  describe('pauseRunner', () => {
    it('当該走者を running → paused に遷移させ他走者は維持', () => {
      const run = createParallelRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error('テスト前提崩れ: start');
      const result = started.data.pauseRunner(performerId('p-1'), wall(T_PLUS_60));
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const p1 = result.data.runnerStates.find((rs) => rs.performerId === performerId('p-1'));
      const p2 = result.data.runnerStates.find((rs) => rs.performerId === performerId('p-2'));
      expect(p1?.status).toBe('paused');
      expect(p2?.status).toBe('running');
    });

    it('対象走者が running でなければ CONFLICT', () => {
      const run = createSingleRun();
      const result = run.pauseRunner(performerId('p-1'), wall(T0));
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('CONFLICT');
    });
  });

  describe('resumeRunner', () => {
    it('paused → running に遷移させ pausedAccumulation に経過秒を加算する', () => {
      const run = createParallelRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error('テスト前提崩れ: start');
      const paused = started.data.pauseRunner(performerId('p-1'), wall(T_PLUS_60));
      if (!isOk(paused)) throw new Error('テスト前提崩れ: pauseRunner');
      const result = paused.data.resumeRunner(performerId('p-1'), wall(T_PLUS_120));
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const p1 = result.data.runnerStates.find((rs) => rs.performerId === performerId('p-1'));
      expect(p1?.status).toBe('running');
      // 60s 一時停止していた分が累計に加算される。
      expect(p1?.toSnapshot().pausedAccumulationSeconds).toBe(sec(60));
    });

    it('対象走者が paused でなければ CONFLICT', () => {
      const run = createSingleRun();
      const started = run.start(wall(T0));
      if (!isOk(started)) throw new Error('テスト前提崩れ: start');
      const result = started.data.resumeRunner(performerId('p-1'), wall(T_PLUS_60));
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('CONFLICT');
    });
  });

});

// エラーの分類と理由が利用側に伝わるよう、公開契約の code と message を検証する。
describe('Run の公開エラーの code と message が一致する', () => {
  describe('対象走者不在の NOT_FOUND (per-runner 操作は method 名込みで固定文字列)', () => {
    it('存在しない走者の開始は NOT_FOUND と操作名を含む理由を返す', () => {
      const result = createSingleRun().startRunner(performerId('unknown'), wall(T0));
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('NOT_FOUND');
      expect(result.error.message).toBe(
        'Run.startRunner: 走者 unknown は当該走の走者ではない',
      );
    });

    it('存在しない走者の一時停止は NOT_FOUND と操作名を含む理由を返す', () => {
      const result = createSingleRun().pauseRunner(performerId('unknown'), wall(T0));
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('NOT_FOUND');
      expect(result.error.message).toBe(
        'Run.pauseRunner: 走者 unknown は当該走の走者ではない',
      );
    });

    it('存在しない走者の再開は NOT_FOUND と操作名を含む理由を返す', () => {
      const result = createSingleRun().resumeRunner(performerId('unknown'), wall(T0));
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('NOT_FOUND');
      expect(result.error.message).toBe(
        'Run.resumeRunner: 走者 unknown は当該走の走者ではない',
      );
    });

    it('存在しない走者の完走確定は NOT_FOUND と操作名を含む理由を返す', () => {
      const result = createSingleRun().finishRunner(performerId('unknown'), wall(T0));
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('NOT_FOUND');
      expect(result.error.message).toBe(
        'Run.finishRunner: 走者 unknown は当該走の走者ではない',
      );
    });

    it('走者不在はアンカー欠落や不正なリタイア理由より先に NOT_FOUND を返す', () => {
      const result = createSingleRun().forfeitRunner(
        performerId('unknown'),
        '',
        wall(T0),
      );
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('NOT_FOUND');
      expect(result.error.message).toBe(
        'Run.forfeitRunner: 走者 unknown は当該走の走者ではない',
      );
    });

    it('存在しない走者の未開始への差戻しは NOT_FOUND と操作名を含む理由を返す', () => {
      const result = createSingleRun().revertRunner(performerId('unknown'));
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('NOT_FOUND');
      expect(result.error.message).toBe(
        'Run.revertRunner: 走者 unknown は当該走の走者ではない',
      );
    });

    it('存在しない走者の確定タイム修正は NOT_FOUND と操作名を含む理由を返す', () => {
      const result = createSingleRun().adjustRunnerFinishTime(
        performerId('unknown'),
        sec(10),
      );
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('NOT_FOUND');
      expect(result.error.message).toBe(
        'Run.adjustRunnerFinishTime: 走者 unknown は当該走の走者ではない',
      );
    });
  });

  describe('anchor 未生成の CONFLICT (走者は存在するが計測基準が無い)', () => {
    it('アンカー未生成の完走確定は CONFLICT と理由を返す', () => {
      const result = createSingleRun().finishRunner(performerId('p-1'), wall(T0));
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('CONFLICT');
      expect(result.error.message).toBe(
        'Run.finishRunner: アンカー未生成のため完走確定できない',
      );
    });

    it('アンカー欠落は不正なリタイア理由より先に CONFLICT を返す', () => {
      const result = createSingleRun().forfeitRunner(
        performerId('p-1'),
        '',
        wall(T0),
      );
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('CONFLICT');
      expect(result.error.message).toBe(
        'Run.forfeitRunner: アンカー未生成のためリタイア確定できない',
      );
    });
  });

  describe('start / bulk 操作の CONFLICT (timerStatus 込みの固定文字列)', () => {
    it('アンカー生成済みの一斉開始は CONFLICT と再開始の理由を返す', () => {
      const started = createSingleRun().start(wall(T0));
      if (!isOk(started)) throw new Error('テスト前提の start に失敗');
      const result = started.data.start(wall(T_PLUS_60));
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('CONFLICT');
      expect(result.error.message).toBe(
        'Run.start: 既にアンカーが生成済み (再 Start は restart 経由)',
      );
    });

    it('一時停止中の走者がいない一斉再開は CONFLICT と理由を返す', () => {
      const result = createSingleRun().resume(wall(T0));
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('CONFLICT');
      expect(result.error.message).toBe(
        'Run.resume: 一時停止中の走者がいないため再開できない (timerStatus=notStarted)',
      );
    });
  });
});

describe('走の復元時の整合性', () => {
  it.each([
    [],
    [
      { performerId: 'p-1', status: 'notStarted', pausedAccumulationSeconds: 0 },
      { performerId: 'p-1', status: 'notStarted', pausedAccumulationSeconds: 0 },
    ],
    [{ performerId: 'p-1', status: 'running', pausedAccumulationSeconds: 0 }],
    [{ performerId: 'p-1', status: 'paused', pausedAccumulationSeconds: 0, lastPausedAt: T0 }],
    [{ performerId: 'p-1', status: 'finished', pausedAccumulationSeconds: 0, finishTimeSeconds: 10 }],
    [{ performerId: 'p-1', status: 'forfeit', pausedAccumulationSeconds: 0,
      finishTimeSeconds: 10, forfeitResult: { reason: '中断' } }],
  ] as const)('走者集合とアンカーが矛盾する永続状態を拒否する: %j', (...runnerStates) => {
    const result = Run.reconstruct({ gameId: 'g-1', correctionOffsetSeconds: 0, runnerStates });
    expect(isErr(result)).toBe(true);
    if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
  });
});
