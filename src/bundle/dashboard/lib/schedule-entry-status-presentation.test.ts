import { describe, expect, it } from 'vitest';

import {
  scheduleEntryStatusLabel,
  scheduleEntryStatusTone,
} from '@/bundle/dashboard/lib/schedule-entry-status-presentation';

describe('進行状態の表示', () => {
  it('未知の状態は元の値をラベルに保ち中立色を選ぶ', () => {
    expect(scheduleEntryStatusLabel('unknown')).toBe('unknown');
    expect(scheduleEntryStatusTone('unknown')).toBe('neutral');
  });
});
