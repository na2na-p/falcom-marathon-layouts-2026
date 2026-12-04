import { describe, expect, it } from 'vitest';

import type { GameId } from '@/domain/game/game-id';
import { createGameId } from '@/domain/game/game-id';
import { ProgressEntry } from '@/domain/progress/progress-entry';
import { ProgressEntryList } from '@/domain/progress/progress-entry-list';
import { isErr, isOk } from '@/domain/shared/result';

// 検証済み ProgressEntry をテスト前提として組み立てる(集約外生成ではなく前提データの用意)。
const buildEntry = (gameId: string, status: string): ProgressEntry => {
  const result = ProgressEntry.create({ gameId, status });
  if (!isOk(result)) throw new Error('テスト前提の生成に失敗');
  return result.data;
};

// findByGameId 検証用に GameId VO を用意する。
const gid = (value: string): GameId => {
  const result = createGameId(value);
  if (!isOk(result)) throw new Error('テスト前提の生成に失敗');
  return result.data;
};

describe('ProgressEntryList', () => {
  it('fromEntries で順序を保持し toSnapshot で取り出せる', () => {
    const list = ProgressEntryList.fromEntries([
      buildEntry('g1', 'current'),
      buildEntry('g2', 'scheduled'),
    ]);
    expect(list.toSnapshot().map((e) => e.gameId)).toEqual(['g1', 'g2']);
  });

  it('findByGameId は命中で該当エントリ、不在で undefined を返す', () => {
    const list = ProgressEntryList.fromEntries([buildEntry('g1', 'scheduled')]);
    expect(list.findByGameId(gid('g1'))?.gameId).toBe('g1');
    expect(list.findByGameId(gid('zzz'))).toBeUndefined();
  });

  it('current は現在(status=current)を射影で返し、不在で undefined を返す', () => {
    const withCurrent = ProgressEntryList.fromEntries([
      buildEntry('g1', 'current'),
      buildEntry('g2', 'scheduled'),
    ]);
    expect(withCurrent.current()?.gameId).toBe('g1');

    const waiting = ProgressEntryList.fromEntries([
      buildEntry('g1', 'scheduled'),
    ]);
    expect(waiting.current()).toBeUndefined();
  });

  it('firstScheduled は最初の予定(status=scheduled)を順序で返す', () => {
    const list = ProgressEntryList.fromEntries([
      buildEntry('g1', 'current'),
      buildEntry('g2', 'scheduled'),
      buildEntry('g3', 'scheduled'),
    ]);
    expect(list.firstScheduled()?.gameId).toBe('g2');
  });

  it('replace は同一 GameId を差し替え順序を保持し、元リストは不変', () => {
    const list = ProgressEntryList.fromEntries([
      buildEntry('g1', 'scheduled'),
      buildEntry('g2', 'scheduled'),
    ]);
    const replaced = list.replace(buildEntry('g2', 'current'));
    expect(replaced.toSnapshot().map((e) => [e.gameId, e.status])).toEqual([
      ['g1', 'scheduled'],
      ['g2', 'current'],
    ]);
    // 元リストは不変。
    expect(list.toSnapshot().map((e) => e.status)).toEqual([
      'scheduled',
      'scheduled',
    ]);
  });

  it('replace は対象 GameId が不在なら無変化', () => {
    const list = ProgressEntryList.fromEntries([buildEntry('g1', 'scheduled')]);
    const replaced = list.replace(buildEntry('zzz', 'current'));
    expect(replaced.toSnapshot().map((e) => e.gameId)).toEqual(['g1']);
  });

  describe('insertAt', () => {
    it('指定位置に差し込み以降が後続へずれ既存は上書き/消失しない', () => {
      const list = ProgressEntryList.fromEntries([
        buildEntry('g1', 'current'),
        buildEntry('g2', 'scheduled'),
      ]);
      const result = list.insertAt(buildEntry('gx', 'scheduled'), 1);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toSnapshot().map((e) => e.gameId)).toEqual([
        'g1',
        'gx',
        'g2',
      ]);
    });

    it('先頭(0)と末尾(length)に挿入できる', () => {
      const list = ProgressEntryList.fromEntries([buildEntry('g1', 'scheduled')]);
      const head = list.insertAt(buildEntry('g0', 'scheduled'), 0);
      const tail = list.insertAt(buildEntry('g2', 'scheduled'), 1);
      if (!isOk(head) || !isOk(tail)) throw new Error('前提操作に失敗');
      expect(head.data.toSnapshot().map((e) => e.gameId)).toEqual(['g0', 'g1']);
      expect(tail.data.toSnapshot().map((e) => e.gameId)).toEqual(['g1', 'g2']);
    });

    it('挿入位置が範囲外(負/length超)は VALIDATION エラーを返す', () => {
      const list = ProgressEntryList.fromEntries([buildEntry('g1', 'scheduled')]);
      const below = list.insertAt(buildEntry('g0', 'scheduled'), -1);
      const above = list.insertAt(buildEntry('g2', 'scheduled'), 2);
      expect(isErr(below)).toBe(true);
      if (isErr(below)) expect(below.error.code).toBe('VALIDATION');
      expect(isErr(above)).toBe(true);
      if (isErr(above)) expect(above.error.code).toBe('VALIDATION');
    });

    it('挿入する GameId が既存と重複すると CONFLICT エラーを返す', () => {
      const list = ProgressEntryList.fromEntries([buildEntry('g1', 'scheduled')]);
      const result = list.insertAt(buildEntry('g1', 'scheduled'), 0);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('CONFLICT');
    });

    it('元リストは不変である', () => {
      const list = ProgressEntryList.fromEntries([buildEntry('g1', 'scheduled')]);
      const result = list.insertAt(buildEntry('g2', 'scheduled'), 0);
      if (!isOk(result)) throw new Error('前提操作に失敗');
      expect(result.data).not.toBe(list);
      expect(list.toSnapshot().map((e) => e.gameId)).toEqual(['g1']);
    });

    it('進行中(current)より前(index 0)への差し込みは tier 不変条件違反で VALIDATION', () => {
      const list = ProgressEntryList.fromEntries([
        buildEntry('g1', 'current'),
        buildEntry('g2', 'scheduled'),
      ]);
      const result = list.insertAt(buildEntry('gx', 'scheduled'), 0);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('進行済み(cancelled)より前(index 0)への差し込みも tier 不変条件違反で VALIDATION', () => {
      const list = ProgressEntryList.fromEntries([
        buildEntry('g1', 'cancelled'),
        buildEntry('g2', 'scheduled'),
      ]);
      const result = list.insertAt(buildEntry('gx', 'scheduled'), 0);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('進行中(current)の直後〜末尾には差し込める', () => {
      const list = ProgressEntryList.fromEntries([
        buildEntry('g1', 'current'),
        buildEntry('g2', 'scheduled'),
      ]);
      const afterCurrent = list.insertAt(buildEntry('gx', 'scheduled'), 1);
      const tail = list.insertAt(buildEntry('gy', 'scheduled'), 2);
      expect(isOk(afterCurrent)).toBe(true);
      expect(isOk(tail)).toBe(true);
    });

    it('全 entry が終端(cancelled)なら末尾のみ差し込め、末尾未満は VALIDATION', () => {
      const list = ProgressEntryList.fromEntries([
        buildEntry('g1', 'cancelled'),
        buildEntry('g2', 'cancelled'),
      ]);
      const tail = list.insertAt(buildEntry('gx', 'scheduled'), 2);
      const beforeTail = list.insertAt(buildEntry('gy', 'scheduled'), 1);
      expect(isOk(tail)).toBe(true);
      expect(isErr(beforeTail)).toBe(true);
      if (isErr(beforeTail)) expect(beforeTail.error.code).toBe('VALIDATION');
    });

    it('全 entry が scheduled なら先頭(0)を含む任意位置に差し込める', () => {
      const list = ProgressEntryList.fromEntries([
        buildEntry('g1', 'scheduled'),
        buildEntry('g2', 'scheduled'),
      ]);
      const head = list.insertAt(buildEntry('gx', 'scheduled'), 0);
      expect(isOk(head)).toBe(true);
    });
  });

  describe('reorder', () => {
    it('scheduled 同士なら順序のみ入替え状態を保持する', () => {
      const list = ProgressEntryList.fromEntries([
        buildEntry('g1', 'scheduled'),
        buildEntry('g2', 'scheduled'),
        buildEntry('g3', 'scheduled'),
      ]);
      const result = list.reorder(['g3', 'g1', 'g2']);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toSnapshot().map((e) => [e.gameId, e.status])).toEqual([
        ['g3', 'scheduled'],
        ['g1', 'scheduled'],
        ['g2', 'scheduled'],
      ]);
    });

    it('非 scheduled(current)は位置固定のまま間の scheduled 同士のみ入替える', () => {
      const list = ProgressEntryList.fromEntries([
        buildEntry('g1', 'current'),
        buildEntry('g2', 'scheduled'),
        buildEntry('g3', 'scheduled'),
      ]);
      // g1(current)は index 0 固定・g2/g3(scheduled)のみ入替える。
      const result = list.reorder(['g1', 'g3', 'g2']);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toSnapshot().map((e) => [e.gameId, e.status])).toEqual([
        ['g1', 'current'],
        ['g3', 'scheduled'],
        ['g2', 'scheduled'],
      ]);
    });

    it('cancelled(skipped tier)も位置固定で scheduled 同士のみ入替え可能', () => {
      const list = ProgressEntryList.fromEntries([
        buildEntry('g1', 'scheduled'),
        buildEntry('g2', 'cancelled'),
        buildEntry('g3', 'scheduled'),
      ]);
      // g2(cancelled)は index 1 固定・g1/g3(scheduled)を入替える。
      const result = list.reorder(['g3', 'g2', 'g1']);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toSnapshot().map((e) => [e.gameId, e.status])).toEqual([
        ['g3', 'scheduled'],
        ['g2', 'cancelled'],
        ['g1', 'scheduled'],
      ]);
    });

    it('非 scheduled(current)を動かす並べ替えは tier 不変条件違反で VALIDATION', () => {
      const list = ProgressEntryList.fromEntries([
        buildEntry('g1', 'current'),
        buildEntry('g2', 'scheduled'),
        buildEntry('g3', 'scheduled'),
      ]);
      const result = list.reorder(['g3', 'g1', 'g2']);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('scheduled を非 scheduled の位置へ押し出す tier 越境も VALIDATION', () => {
      const list = ProgressEntryList.fromEntries([
        buildEntry('g1', 'current'),
        buildEntry('g2', 'scheduled'),
      ]);
      // g2 を index 0 に置くと current(g1)が index 1 へずれる = tier 越境。
      const result = list.reorder(['g2', 'g1']);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('cancelled(skipped)を動かす並べ替えも VALIDATION(skipped tier は位置固定)', () => {
      const list = ProgressEntryList.fromEntries([
        buildEntry('g1', 'scheduled'),
        buildEntry('g2', 'cancelled'),
      ]);
      const result = list.reorder(['g2', 'g1']);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('集合に不足があれば VALIDATION エラーを返す', () => {
      const list = ProgressEntryList.fromEntries([
        buildEntry('g1', 'scheduled'),
        buildEntry('g2', 'scheduled'),
      ]);
      const result = list.reorder(['g1']);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('集合に過剰があれば VALIDATION エラーを返す', () => {
      const list = ProgressEntryList.fromEntries([
        buildEntry('g1', 'scheduled'),
        buildEntry('g2', 'scheduled'),
      ]);
      const result = list.reorder(['g1', 'g2', 'g3']);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('入力に重複があれば VALIDATION エラーを返す', () => {
      const list = ProgressEntryList.fromEntries([
        buildEntry('g1', 'scheduled'),
        buildEntry('g2', 'scheduled'),
      ]);
      const result = list.reorder(['g1', 'g1']);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('元リストは不変である', () => {
      const list = ProgressEntryList.fromEntries([
        buildEntry('g1', 'scheduled'),
        buildEntry('g2', 'scheduled'),
      ]);
      const result = list.reorder(['g2', 'g1']);
      if (!isOk(result)) throw new Error('前提操作に失敗');
      expect(result.data).not.toBe(list);
      expect(list.toSnapshot().map((e) => e.gameId)).toEqual(['g1', 'g2']);
    });
  });
});

it('入力配列の後続変更から進行集合を隔離する', () => {
  const entries = [buildEntry('g1', 'current')];
  const list = ProgressEntryList.fromEntries(entries);
  Reflect.set(entries, 0, buildEntry('g2', 'scheduled'));
  expect(list.toSnapshot()).toEqual([{ gameId: 'g1', status: 'current' }]);
});
