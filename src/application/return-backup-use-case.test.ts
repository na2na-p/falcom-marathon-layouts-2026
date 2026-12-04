import { describe, expect, it, vi } from 'vitest';

import { ReturnBackupUseCase } from '@/application/return-backup-use-case';
import type { LiveSchedule as LiveScheduleType } from '@/domain/progress/live-schedule';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import { isOk, ok } from '@/domain/shared/result';

describe('ReturnBackupUseCase', () => {
  it('予定バックアップを削除し現在状態を保って保存する', async () => {
    const created = LiveSchedule.create({ entries: [
      { gameId: 'g1', status: 'current' },
      { gameId: 'g2', status: 'scheduled', isBackup: true },
      { gameId: 'g3', status: 'scheduled' },
    ] });
    if (!isOk(created)) throw new Error('テスト前提崩れ');
    const save = vi.fn((schedule: LiveScheduleType) => {
      expect(schedule).toBeInstanceOf(LiveSchedule);
      return ok(undefined);
    });
    const repository: LiveScheduleRepository = { load: () => ok(created.data), save };
    const result = await new ReturnBackupUseCase({ liveScheduleRepository: repository }).execute({ gameId: 'g2' });
    expect(isOk(result)).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0].toSnapshot().entries.map((entry) => entry.gameId)).toEqual(['g1', 'g3']);
  });
});
