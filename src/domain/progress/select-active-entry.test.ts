import { describe, expect, it } from 'vitest';

import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import { selectActiveEntry } from '@/domain/progress/select-active-entry';

// status のみが選定の関心。gameId は選定結果の同一性判定に使う。
const schedule = (
  entries: readonly {
    readonly gameId: string;
    readonly status: 'scheduled' | 'current' | 'closing' | 'finished' | 'cancelled';
  }[],
): LiveScheduleDTO => ({ entries });

describe('selectActiveEntry', () => {
  it('current エントリを active として返す(gameId も一致)', () => {
    const result = selectActiveEntry(
      schedule([
        { gameId: 'g-1', status: 'finished' },
        { gameId: 'g-2', status: 'current' },
        { gameId: 'g-3', status: 'scheduled' },
      ]),
    );
    expect(result.entry?.gameId).toBe('g-2');
    expect(result.gameId).toBe('g-2');
  });

  it('current 不在で closing がいれば closing を active として返す', () => {
    const result = selectActiveEntry(
      schedule([
        { gameId: 'g-prev', status: 'finished' },
        { gameId: 'g-active', status: 'closing' },
        { gameId: 'g-next', status: 'scheduled' },
      ]),
    );
    expect(result.entry?.gameId).toBe('g-active');
    expect(result.gameId).toBe('g-active');
  });

  it('current を closing より優先する(配列順が closing 先頭でも current を採る)', () => {
    // 集約不変条件では current/closing の同時存在は起こらないが、選定則の順位付けを固定する。
    const result = selectActiveEntry(
      schedule([
        { gameId: 'g-closing', status: 'closing' },
        { gameId: 'g-current', status: 'current' },
      ]),
    );
    expect(result.gameId).toBe('g-current');
  });

  it('active(current/closing)不在なら entry=undefined・gameId=null', () => {
    const result = selectActiveEntry(
      schedule([
        { gameId: 'g-1', status: 'finished' },
        { gameId: 'g-2', status: 'scheduled' },
        { gameId: 'g-3', status: 'cancelled' },
      ]),
    );
    expect(result.entry).toBeUndefined();
    expect(result.gameId).toBeNull();
  });

  it('schedule が undefined なら entry=undefined・gameId=null', () => {
    const result = selectActiveEntry(undefined);
    expect(result.entry).toBeUndefined();
    expect(result.gameId).toBeNull();
  });

  it('entries が空配列なら entry=undefined・gameId=null', () => {
    const result = selectActiveEntry(schedule([]));
    expect(result.entry).toBeUndefined();
    expect(result.gameId).toBeNull();
  });
});
