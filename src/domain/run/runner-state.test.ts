import { describe, expect, it } from 'vitest';

import { RunnerState, type RunnerStateDTO } from '@/domain/run/runner-state';
import { isErr, isOk } from '@/domain/shared/result';

// 復元 DTO のベース(全走者共通の必須項目)。個別テストで status 等を上書きする。
const baseDto = (overrides: Partial<RunnerStateDTO> = {}): RunnerStateDTO => ({
  performerId: 'p-1',
  status: 'notStarted',
  pausedAccumulationSeconds: 0,
  ...overrides,
});

describe('RunnerState', () => {
  describe('reconstruct 条件付き必須の不変条件', () => {
    it('status=paused だが lastPausedAt が未設定なら VALIDATION で拒否する', () => {
      // 凍結すべき一時停止走者が lastPausedAt を欠くと now 基準で経過が進み続けるため復元を拒む。
      const result = RunnerState.reconstruct(
        baseDto({ status: 'paused' }),
      );
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('VALIDATION');
    });

    it('status=paused かつ lastPausedAt があれば復元できる', () => {
      const result = RunnerState.reconstruct(
        baseDto({
          status: 'paused',
          lastPausedAt: '2026-06-21T10:00:00+09:00',
        }),
      );
      expect(isOk(result)).toBe(true);
    });

    it('status=forfeit だが finishTime が未設定なら VALIDATION で拒否する', () => {
      // リタイア確定走者が finishTime を欠くと凍結値を持たず now 基準で進むため復元を拒む。
      const result = RunnerState.reconstruct(
        baseDto({
          status: 'forfeit',
          forfeitResult: { reason: 'テスト理由' },
        }),
      );
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('VALIDATION');
    });

    it('status=forfeit かつ finishTime / forfeitResult が揃えば復元できる', () => {
      const result = RunnerState.reconstruct(
        baseDto({
          status: 'forfeit',
          finishTimeSeconds: 120,
          forfeitResult: { reason: 'テスト理由' },
        }),
      );
      expect(isOk(result)).toBe(true);
    });
  });
});
