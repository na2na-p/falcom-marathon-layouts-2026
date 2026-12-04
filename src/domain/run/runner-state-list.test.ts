import { describe, expect, it } from 'vitest';

import {
  createPerformerId,
  type PerformerId,
} from '@/domain/performer/performer-id';
import { RunnerState, type RunnerStateDTO } from '@/domain/run/runner-state';
import { RunnerStateList } from '@/domain/run/runner-state-list';
import { appError } from '@/domain/shared/app-error';
import { err, isErr, isOk, ok } from '@/domain/shared/result';
import {
  createWallClockTime,
  type WallClockTime,
} from '@/domain/time/wall-clock-time';

// 検証済み PerformerId をテスト前提として組み立てる (失敗時は前提崩壊として即例外)。
const performerId = (raw: string): PerformerId => {
  const result = createPerformerId(raw);
  if (!isOk(result)) throw new Error(`テスト前提の PerformerId 生成に失敗: ${raw}`);
  return result.data;
};

// pause / resume の遷移入力に用いる検証済み WallClockTime。
const wall = (raw: string): WallClockTime => {
  const result = createWallClockTime(raw);
  if (!isOk(result)) throw new Error(`テスト前提の WallClockTime 生成に失敗: ${raw}`);
  return result.data;
};

// notStarted の RunnerState を用意する (集約内生成と同じ経路)。
const notStarted = (raw: string): RunnerState =>
  RunnerState.create(performerId(raw));

const buildList = (ids: readonly string[]): RunnerStateList =>
  RunnerStateList.fromStates(ids.map((id) => notStarted(id)));

describe('RunnerStateList', () => {
  describe('fromStates / toArray / toSnapshot', () => {
    it('fromStates は順序を保持し toArray で取り出せる', () => {
      const list = buildList(['p-1', 'p-2', 'p-3']);
      expect(list.toArray().map((rs) => rs.performerId)).toEqual([
        'p-1',
        'p-2',
        'p-3',
      ]);
    });

    it('toSnapshot は順序保持で DTO 配列へ変換する', () => {
      const list = buildList(['p-1', 'p-2']);
      expect(list.toSnapshot().map((dto) => dto.performerId)).toEqual([
        'p-1',
        'p-2',
      ]);
      expect(list.toSnapshot().every((dto) => dto.status === 'notStarted')).toBe(
        true,
      );
    });
  });

  describe('reconstruct', () => {
    it('全 DTO が妥当なら順序保持で復元する', () => {
      const dtos: readonly RunnerStateDTO[] = [
        { performerId: 'p-1', status: 'notStarted', pausedAccumulationSeconds: 0 },
        { performerId: 'p-2', status: 'running', pausedAccumulationSeconds: 0 },
      ];
      const result = RunnerStateList.reconstruct(dtos);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toArray().map((rs) => rs.status)).toEqual([
        'notStarted',
        'running',
      ]);
    });

    it('1 件でも不正 DTO があれば最初のエラーで短絡する', () => {
      const dtos: readonly RunnerStateDTO[] = [
        { performerId: 'p-1', status: 'notStarted', pausedAccumulationSeconds: 0 },
        // status=finished だが finishTime 未設定 = 不変条件違反。
        { performerId: 'p-2', status: 'finished', pausedAccumulationSeconds: 0 },
      ];
      const result = RunnerStateList.reconstruct(dtos);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });

  describe('statuses / isEmpty', () => {
    it('statuses は各走者の status を順序保持で射影する', () => {
      const list = buildList(['p-1', 'p-2']);
      expect(list.statuses()).toEqual(['notStarted', 'notStarted']);
    });

    it('isEmpty は 0 件で true・1 件以上で false', () => {
      expect(RunnerStateList.fromStates([]).isEmpty()).toBe(true);
      expect(buildList(['p-1']).isEmpty()).toBe(false);
    });
  });

  describe('some / every', () => {
    it('some はいずれかが述語を満たすとき true', () => {
      const list = buildList(['p-1', 'p-2']);
      expect(list.some((rs) => rs.status === 'notStarted')).toBe(true);
      expect(list.some((rs) => rs.status === 'running')).toBe(false);
    });

    it('every は全走者が述語を満たすとき true (0 件は true)', () => {
      const list = buildList(['p-1', 'p-2']);
      expect(list.every((rs) => rs.status === 'notStarted')).toBe(true);
      expect(list.every((rs) => rs.performerId === 'p-1')).toBe(false);
      expect(RunnerStateList.fromStates([]).every(() => false)).toBe(true);
    });
  });

  describe('updateById', () => {
    it('対象走者のみ transform で差し替え順序と他走者を保持する', () => {
      const list = buildList(['p-1', 'p-2']);
      const result = list.updateById(performerId('p-1'), (rs) => rs.start());
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toArray().map((rs) => rs.status)).toEqual([
        'running',
        'notStarted',
      ]);
    });

    it('対象不在は notFound 種別を返す (呼出側が NOT_FOUND を組み立てる)', () => {
      const list = buildList(['p-1']);
      const result = list.updateById(performerId('zzz'), (rs) => rs.start());
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.kind).toBe('notFound');
    });

    it('transform の失敗はその AppError を error 種別で伝播する', () => {
      const list = buildList(['p-1']);
      // notStarted は pause 不可 (running のみ) → RunnerState.pause が CONFLICT。
      const result = list.updateById(performerId('p-1'), (rs) =>
        rs.pause(wall('2026-06-20T13:00:00+09:00')),
      );
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      if (result.error.kind !== 'error') throw new Error('error 種別を期待');
      expect(result.error.error.code).toBe('CONFLICT');
    });

    it('元リストは不変である', () => {
      const list = buildList(['p-1']);
      const result = list.updateById(performerId('p-1'), (rs) => rs.start());
      if (!isOk(result)) throw new Error('前提操作に失敗');
      expect(result.data).not.toBe(list);
      expect(list.statuses()).toEqual(['notStarted']);
    });
  });

  describe('mapAll', () => {
    it('全走者に transform を適用した新リストを返す', () => {
      const list = buildList(['p-1', 'p-2']);
      const result = list.mapAll((rs) => rs.start());
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.statuses()).toEqual(['running', 'running']);
    });

    it('条件付き transform (ok(rs) で据え置き) を混在できる', () => {
      const started = buildList(['p-1', 'p-2']).mapAll((rs) => rs.start());
      if (!isOk(started)) throw new Error('前提操作に失敗');
      // p-1 のみ pause、p-2 は据え置き。
      const result = started.data.mapAll((rs) =>
        rs.performerId === 'p-1'
          ? rs.pause(wall('2026-06-20T13:01:00+09:00'))
          : ok(rs),
      );
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.statuses()).toEqual(['paused', 'running']);
    });

    it('1 件でも transform が失敗すれば最初のエラーで短絡する', () => {
      const list = buildList(['p-1', 'p-2']);
      // notStarted に対する pause は全て CONFLICT。
      const result = list.mapAll((rs) =>
        rs.pause(wall('2026-06-20T13:00:00+09:00')),
      );
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('CONFLICT');
    });

    it('呼出側で任意 AppError を返す transform も伝播する', () => {
      const list = buildList(['p-1']);
      const sentinel = appError('INTERNAL', 'テスト用の失敗');
      const result = list.mapAll(() => err(sentinel));
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error).toBe(sentinel);
    });
  });

  describe('resetAll', () => {
    it('全走者を notStarted で作り直し PerformerId と順序を保持する', () => {
      const started = buildList(['p-1', 'p-2']).mapAll((rs) => rs.start());
      if (!isOk(started)) throw new Error('前提操作に失敗');
      const reset = started.data.resetAll();
      expect(reset.toArray().map((rs) => rs.performerId)).toEqual([
        'p-1',
        'p-2',
      ]);
      expect(reset.statuses()).toEqual(['notStarted', 'notStarted']);
    });
  });
});

it('走者配列の入力と公開参照から集合を変更できない', () => {
  const states = [notStarted('p-1')];
  const list = RunnerStateList.fromStates(states);
  Reflect.set(states, 0, notStarted('p-2'));
  expect(list.toArray().map((state) => state.performerId)).toEqual(['p-1']);
  Reflect.set(list.toArray(), 0, notStarted('p-3'));
  expect(list.toArray().map((state) => state.performerId)).toEqual(['p-1']);
});
