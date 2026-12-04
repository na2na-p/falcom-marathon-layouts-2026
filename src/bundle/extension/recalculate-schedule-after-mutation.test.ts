import { describe, expect, it, vi } from 'vitest';

import type { RecalculateScheduledStartTimeUseCase } from '@/application/recalculate-scheduled-start-time-use-case';
import { triggerRecalculate } from '@/bundle/extension/recalculate-schedule-after-mutation';
import { appError } from '@/domain/shared/app-error';
import { err, ok } from '@/domain/shared/result';
const NOW_ISO = '2026-06-21T13:00:00.000Z';

describe('triggerRecalculate', () => {
  const makeRecalc = (
    result: Awaited<ReturnType<RecalculateScheduledStartTimeUseCase['execute']>>,
  ): Pick<RecalculateScheduledStartTimeUseCase, 'execute'> => ({
    execute: vi.fn(() => Promise.resolve(result)),
  });

  it('再計算成功時は true を返す', async () => {
    const useCase = makeRecalc(ok({ warnings: [] }));
    const result = await triggerRecalculate(useCase, NOW_ISO);
    expect(result).toBe(true);
  });

  it('再計算失敗時は false を返す(best-effort・例外は投げない)', async () => {
    const useCase = makeRecalc(err(appError('EXTERNAL', 'replicant 失敗')));
    const result = await triggerRecalculate(useCase, NOW_ISO);
    expect(result).toBe(false);
  });
});

