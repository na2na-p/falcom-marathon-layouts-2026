import { describe, expect, it } from 'vitest';

import {
  BACKUP_DRAG_ID_PREFIX,
  decideScheduleDrop,
} from '@/bundle/dashboard/sections/schedule-panel/decide-schedule-drop';

describe('decideScheduleDrop 純関数', () => {
  const scheduleIds: readonly string[] = ['g-1', 'g-2', 'g-3'];
  // 既定は全件 scheduled(並べ替え自由)。tier 制約の検証は専用 describe で非 scheduled を混在させる。
  const allScheduled: ReadonlySet<string> = new Set(scheduleIds);

  describe('Schedule 内 reorder (全件 scheduled)', () => {
    it('active と over が異なる位置なら reorder を返し orderedIds は scheduled 部分列の arrayMove 結果', () => {
      const result = decideScheduleDrop({
        scheduleIds,
        scheduledIds: allScheduled,
        activeId: 'g-1',
        backupSide: 'before',
        overId: 'g-3',
      });
      expect(result).toEqual({
        kind: 'reorder',
        orderedIds: ['g-2', 'g-3', 'g-1'],
      });
    });

    it('over が undefined なら noop (リスト外ドロップ)', () => {
      const result = decideScheduleDrop({
        scheduleIds,
        scheduledIds: allScheduled,
        activeId: 'g-1',
        backupSide: 'before',
        overId: undefined,
      });
      expect(result).toEqual({ kind: 'noop' });
    });

    it('active と over が同じなら noop', () => {
      const result = decideScheduleDrop({
        scheduleIds,
        scheduledIds: allScheduled,
        activeId: 'g-2',
        backupSide: 'before',
        overId: 'g-2',
      });
      expect(result).toEqual({ kind: 'noop' });
    });

    it('active が schedule ids に含まれないなら noop', () => {
      const result = decideScheduleDrop({
        scheduleIds,
        scheduledIds: allScheduled,
        activeId: 'unknown',
        backupSide: 'before',
        overId: 'g-1',
      });
      expect(result).toEqual({ kind: 'noop' });
    });

    it('over が schedule ids に含まれないなら noop', () => {
      const result = decideScheduleDrop({
        scheduleIds,
        scheduledIds: allScheduled,
        activeId: 'g-1',
        backupSide: 'before',
        overId: 'unknown',
      });
      expect(result).toEqual({ kind: 'noop' });
    });
  });

  describe('tier 制約 (scheduled 以外は並べ替え不可)', () => {
    // g-1: current(非 scheduled)/ g-2, g-3: scheduled。
    const scheduledOnly: ReadonlySet<string> = new Set(['g-2', 'g-3']);

    it('active が非 scheduled(current)なら reorder せず noop', () => {
      const result = decideScheduleDrop({
        scheduleIds,
        scheduledIds: scheduledOnly,
        activeId: 'g-1',
        backupSide: 'before',
        overId: 'g-3',
      });
      expect(result).toEqual({ kind: 'noop' });
    });

    it('over が非 scheduled(current)なら reorder せず noop', () => {
      const result = decideScheduleDrop({
        scheduleIds,
        scheduledIds: scheduledOnly,
        activeId: 'g-2',
        backupSide: 'before',
        overId: 'g-1',
      });
      expect(result).toEqual({ kind: 'noop' });
    });

    it('scheduled 同士は入替え、非 scheduled は元 index に固定される', () => {
      // g-2 を g-3 の位置へ。非 scheduled の g-1 は index 0 に残る。
      const result = decideScheduleDrop({
        scheduleIds,
        scheduledIds: scheduledOnly,
        activeId: 'g-2',
        backupSide: 'before',
        overId: 'g-3',
      });
      expect(result).toEqual({
        kind: 'reorder',
        orderedIds: ['g-1', 'g-3', 'g-2'],
      });
    });

    it('非 scheduled を跨ぐ scheduled 入替えでも非 scheduled は動かない', () => {
      // g-1:sch, g-2:current, g-3:sch。g-1 を g-3 の位置へ入替え、g-2(current)は index 1 固定。
      const straddleScheduled: ReadonlySet<string> = new Set(['g-1', 'g-3']);
      const result = decideScheduleDrop({
        scheduleIds,
        scheduledIds: straddleScheduled,
        activeId: 'g-1',
        backupSide: 'before',
        overId: 'g-3',
      });
      expect(result).toEqual({
        kind: 'reorder',
        orderedIds: ['g-3', 'g-2', 'g-1'],
      });
    });

    it.each(['before', 'after'] as const)('backup の %s の drop 先が非 scheduled(current)なら noop', (backupSide) => {
      const result = decideScheduleDrop({
        scheduleIds,
        scheduledIds: scheduledOnly,
        activeId: `${BACKUP_DRAG_ID_PREFIX}g-99`,
        backupSide,
        overId: 'g-1',
      });
      expect(result).toEqual({ kind: 'noop' });
    });

    it('backup の drop 先が scheduled なら insertBackup(position は over の index)', () => {
      const result = decideScheduleDrop({
        scheduleIds,
        scheduledIds: scheduledOnly,
        activeId: `${BACKUP_DRAG_ID_PREFIX}g-99`,
        backupSide: 'before',
        overId: 'g-3',
      });
      expect(result).toEqual({
        kind: 'insertBackup',
        gameId: 'g-99',
        position: 2,
      });
    });
  });

  describe('Backup → Schedule の cross-list drag', () => {
    it.each([
      ['g-2', 'before', 1],
      ['g-2', 'after', 2],
      ['g-3', 'after', 3],
    ] as const)('予定行 %s の %s に差し込む', (overId, backupSide, position) => {
      expect(decideScheduleDrop({
        scheduleIds,
        scheduledIds: allScheduled,
        activeId: `${BACKUP_DRAG_ID_PREFIX}g-99`,
        overId,
        backupSide,
      })).toEqual({ kind: 'insertBackup', gameId: 'g-99', position });
    });

    it('差し込み位置を判定できない場合は noop', () => {
      expect(decideScheduleDrop({
        scheduleIds,
        scheduledIds: allScheduled,
        activeId: `${BACKUP_DRAG_ID_PREFIX}g-99`,
        overId: 'g-2',
        backupSide: undefined,
      })).toEqual({ kind: 'noop' });
    });

    it('backup を先頭 schedule item 上に drop すると position=0 (LiveSchedule.insertAt の先頭)', () => {
      const result = decideScheduleDrop({
        scheduleIds,
        scheduledIds: allScheduled,
        activeId: `${BACKUP_DRAG_ID_PREFIX}g-99`,
        backupSide: 'before',
        overId: 'g-1',
      });
      expect(result).toEqual({
        kind: 'insertBackup',
        gameId: 'g-99',
        position: 0,
      });
    });

    it('backup を別の backup 上に drop すると noop (pool 内並び替えは意味を持たない)', () => {
      const result = decideScheduleDrop({
        scheduleIds,
        scheduledIds: allScheduled,
        activeId: `${BACKUP_DRAG_ID_PREFIX}g-99`,
        backupSide: 'before',
        overId: `${BACKUP_DRAG_ID_PREFIX}g-98`,
      });
      expect(result).toEqual({ kind: 'noop' });
    });

    it('backup を schedule に存在しない id 上に drop すると noop', () => {
      const result = decideScheduleDrop({
        scheduleIds,
        scheduledIds: allScheduled,
        activeId: `${BACKUP_DRAG_ID_PREFIX}g-99`,
        backupSide: 'before',
        overId: 'g-not-found',
      });
      expect(result).toEqual({ kind: 'noop' });
    });

    it('prefix のみの空 gameId は noop (退行的に保護)', () => {
      const result = decideScheduleDrop({
        scheduleIds,
        scheduledIds: allScheduled,
        activeId: BACKUP_DRAG_ID_PREFIX,
        backupSide: 'before',
        overId: 'g-1',
      });
      expect(result).toEqual({ kind: 'noop' });
    });
  });

  describe('Schedule → Backup の cross-list drag', () => {
    it('schedule item を backup 上に drop しても noop (skip API は意味が違うため)', () => {
      const result = decideScheduleDrop({
        scheduleIds,
        scheduledIds: allScheduled,
        activeId: 'g-1',
        backupSide: 'before',
        overId: `${BACKUP_DRAG_ID_PREFIX}g-99`,
      });
      expect(result).toEqual({ kind: 'noop' });
    });
  });
});
