import { describe, expect, it } from 'vitest';

import {
  type PendingChange,
  projectSchedule,
} from '@/bundle/dashboard/lib/schedule-projection';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';

const base: readonly ProgressEntryDTO[] = [
  { gameId: 'g-1', status: 'current' },
  { gameId: 'g-2', status: 'scheduled' },
  { gameId: 'g-3', status: 'scheduled' },
];

describe('projectSchedule', () => {
  it('changes が空なら base entries をそのまま返し uncommitted は空集合', () => {
    const result = projectSchedule(base, []);
    expect(result.entries).toEqual(base);
    expect(result.uncommittedGameIds.size).toBe(0);
  });

  it('reorder は orderedIds の順に並び替え、関係する id を uncommitted に積む', () => {
    const change: PendingChange = {
      kind: 'reorder',
      orderedIds: ['g-2', 'g-3', 'g-1'],
    };
    const result = projectSchedule(base, [change]);
    expect(result.entries.map((e) => e.gameId)).toEqual(['g-2', 'g-3', 'g-1']);
    expect(Array.from(result.uncommittedGameIds).toSorted()).toEqual([
      'g-1',
      'g-2',
      'g-3',
    ]);
  });

  it('reorder は位置が実際に変わった行だけを uncommitted に積む (未移動行は付けない)', () => {
    const base4: readonly ProgressEntryDTO[] = [
      { gameId: 'g-1', status: 'current' },
      { gameId: 'g-2', status: 'scheduled' },
      { gameId: 'g-3', status: 'scheduled' },
      { gameId: 'g-4', status: 'scheduled' },
    ];
    // g-2 と g-3 だけ入れ替え、g-1(current)/g-4 は位置不変。
    const change: PendingChange = {
      kind: 'reorder',
      orderedIds: ['g-1', 'g-3', 'g-2', 'g-4'],
    };
    const result = projectSchedule(base4, [change]);
    expect(result.entries.map((e) => e.gameId)).toEqual([
      'g-1',
      'g-3',
      'g-2',
      'g-4',
    ]);
    expect(Array.from(result.uncommittedGameIds).toSorted()).toEqual([
      'g-2',
      'g-3',
    ]);
    expect(result.uncommittedGameIds.has('g-1')).toBe(false);
    expect(result.uncommittedGameIds.has('g-4')).toBe(false);
  });

  it('reorder の orderedIds に含まれない id は末尾へ温存する (replay 整合性)', () => {
    const change: PendingChange = {
      kind: 'reorder',
      orderedIds: ['g-2'],
    };
    const result = projectSchedule(base, [change]);
    expect(result.entries.map((e) => e.gameId)).toEqual(['g-2', 'g-1', 'g-3']);
  });

  it('insertBackup は projection 上 scheduled の架空 entry として指定位置に挿入される', () => {
    const change: PendingChange = {
      kind: 'insertBackup',
      gameId: 'g-99',
      position: 1,
    };
    const result = projectSchedule(base, [change]);
    expect(result.entries.map((e) => e.gameId)).toEqual([
      'g-1',
      'g-99',
      'g-2',
      'g-3',
    ]);
    expect(result.entries[1]?.status).toBe('scheduled');
    expect(result.entries[1]?.isBackup).toBe(true);
    expect(result.uncommittedGameIds.has('g-99')).toBe(true);
  });

  it('insertBackup の position は 0..length にクランプされる (上限超過は末尾)', () => {
    const change: PendingChange = {
      kind: 'insertBackup',
      gameId: 'g-99',
      position: 999,
    };
    const result = projectSchedule(base, [change]);
    expect(result.entries.map((e) => e.gameId)).toEqual([
      'g-1',
      'g-2',
      'g-3',
      'g-99',
    ]);
  });

  it('skip は status を cancelled にし他フィールドを温存する', () => {
    const baseWithMeta: readonly ProgressEntryDTO[] = [
      { gameId: 'g-1', status: 'scheduled', prepTimeSeconds: 100 },
    ];
    const change: PendingChange = {
      kind: 'skip',
      gameId: 'g-1',
      undo: false,
    };
    const result = projectSchedule(baseWithMeta, [change]);
    expect(result.entries[0]?.status).toBe('cancelled');
    expect(result.entries[0]?.prepTimeSeconds).toBe(100);
    expect(result.uncommittedGameIds.has('g-1')).toBe(true);
  });

  it('skip undo=true は status を scheduled へ戻す', () => {
    const cancelled: readonly ProgressEntryDTO[] = [
      { gameId: 'g-2', status: 'cancelled' },
    ];
    const change: PendingChange = {
      kind: 'skip',
      gameId: 'g-2',
      undo: true,
    };
    const result = projectSchedule(cancelled, [change]);
    expect(result.entries[0]?.status).toBe('scheduled');
  });

  it('insertBackup → reorder の連結は最終 projection で reorder の並びを反映する', () => {
    const changes: readonly PendingChange[] = [
      { kind: 'insertBackup', gameId: 'g-99', position: 1 },
      { kind: 'reorder', orderedIds: ['g-99', 'g-1', 'g-2', 'g-3'] },
    ];
    const result = projectSchedule(base, changes);
    expect(result.entries.map((e) => e.gameId)).toEqual([
      'g-99',
      'g-1',
      'g-2',
      'g-3',
    ]);
  });

  it('advance は entries の並び・status を変えず、対象 gameId だけ uncommitted に積む', () => {
    // advance(closing→次へ昇格)は本質的にサーバ側の遷移操作で、ローカル projection 上で
    // 行を入れ替える表現は持たない(commit 後の live 反映で状態が更新される)。
    // 触れた目印として row に「未反映」を出すため uncommittedGameIds には積む。
    const change: PendingChange = { kind: 'advance', gameId: 'g-1' };
    const result = projectSchedule(base, [change]);
    expect(result.entries).toEqual(base);
    expect(result.uncommittedGameIds.has('g-1')).toBe(true);
    expect(result.uncommittedGameIds.size).toBe(1);
  });
});
