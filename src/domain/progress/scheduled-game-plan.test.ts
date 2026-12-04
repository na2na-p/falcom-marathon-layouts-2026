import { describe, expect, it } from 'vitest';

import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';
import { ScheduledGamePlan } from '@/domain/progress/scheduled-game-plan';
import { isOk } from '@/domain/shared/result';

// 選択則の入力に必要な 4 フィールドだけを差し替える最小 entry を組む。
const entry = (overrides: Partial<ProgressEntryDTO> = {}): ScheduledGamePlan => {
  const result = ScheduledGamePlan.create(overrides);
  if (!isOk(result)) throw new Error('予定値の生成に失敗');
  return result.data;
};

const effectiveScheduledStartTime = (plan: ScheduledGamePlan): string | undefined => plan.effectiveStartTime;
const effectivePrepTimeSeconds = (plan: ScheduledGamePlan): number | undefined => plan.effectivePrepTime;

describe('ScheduledGamePlan', () => {
  describe('effectiveScheduledStartTime', () => {
    it('override があれば override 値を優先する', () => {
      expect(
        effectiveScheduledStartTime(
          entry({
            overrideScheduledTime: '2026-01-02T00:00:00.000Z',
            scheduledStartTime: '2026-01-01T00:00:00.000Z',
          }),
        ),
      ).toBe('2026-01-02T00:00:00.000Z');
    });

    it('override 未設定なら既定/計算値を返す', () => {
      expect(
        effectiveScheduledStartTime(
          entry({ scheduledStartTime: '2026-01-01T00:00:00.000Z' }),
        ),
      ).toBe('2026-01-01T00:00:00.000Z');
    });

    it('双方未設定なら undefined を返す', () => {
      expect(effectiveScheduledStartTime(entry())).toBeUndefined();
    });
  });

  describe('effectivePrepTimeSeconds', () => {
    it('override があれば override 値を優先する', () => {
      expect(
        effectivePrepTimeSeconds(
          entry({ overridePrepTimeSeconds: 120, prepTimeSeconds: 300 }),
        ),
      ).toBe(120);
    });

    it('override が 0 でも 0 を優先し既定値へ倒さない(?? の境界)', () => {
      expect(
        effectivePrepTimeSeconds(
          entry({ overridePrepTimeSeconds: 0, prepTimeSeconds: 300 }),
        ),
      ).toBe(0);
    });

    it('override 未設定なら既定/計算値を返す', () => {
      expect(effectivePrepTimeSeconds(entry({ prepTimeSeconds: 300 }))).toBe(
        300,
      );
    });

    it('双方未設定なら undefined を返す', () => {
      expect(effectivePrepTimeSeconds(entry())).toBeUndefined();
    });
  });
});
