import { describe, expect, it } from 'vitest';

import type { ProgressStatus } from '@/domain/progress/progress-status';
import {
  canTransitionTo,
  createProgressStatus,
  isCurrentOrClosing,
} from '@/domain/progress/progress-status';
import { isErr, isOk } from '@/domain/shared/result';

// 5状態の全25順序対と期待値(許可12・それ以外不可)。予定->完了の直行が false で、
// closing は current の延長(advance→finished・revert→current・skip→cancelled)である点が重要。
const transitions = [
  ['scheduled', 'scheduled', false],
  ['scheduled', 'current', true],
  ['scheduled', 'closing', false],
  ['scheduled', 'finished', false],
  ['scheduled', 'cancelled', true],
  ['current', 'scheduled', true],
  ['current', 'current', false],
  ['current', 'closing', true],
  ['current', 'finished', true],
  ['current', 'cancelled', true],
  ['closing', 'scheduled', false],
  ['closing', 'current', true],
  ['closing', 'closing', false],
  ['closing', 'finished', true],
  ['closing', 'cancelled', true],
  ['finished', 'scheduled', false],
  ['finished', 'current', true],
  ['finished', 'closing', false],
  ['finished', 'finished', false],
  ['finished', 'cancelled', false],
  ['cancelled', 'scheduled', true],
  ['cancelled', 'current', false],
  ['cancelled', 'closing', false],
  ['cancelled', 'finished', false],
  ['cancelled', 'cancelled', false],
] as const satisfies readonly (readonly [
  ProgressStatus,
  ProgressStatus,
  boolean,
])[];

describe('ProgressStatus', () => {
  describe('createProgressStatus', () => {
    it.each(['scheduled', 'current', 'closing', 'finished', 'cancelled'])(
      '%s を生成できる',
      (value) => {
        const result = createProgressStatus(value);
        expect(isOk(result)).toBe(true);
        if (isOk(result)) expect(result.data).toBe(value);
      },
    );

    it('列挙外の値は VALIDATION エラーを返す', () => {
      const result = createProgressStatus('pending');
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });

  describe('canTransitionTo', () => {
    it.each(transitions)(
      '%s から %s への遷移可否は %s',
      (current, next, expected) => {
        expect(canTransitionTo(current, next)).toBe(expected);
      },
    );
  });

  describe('isCurrentOrClosing', () => {
    it.each([
      ['current', true],
      ['closing', true],
      ['scheduled', false],
      ['finished', false],
      ['cancelled', false],
    ] as const satisfies readonly (readonly [ProgressStatus, boolean])[])(
      '%s の active(current/closing)判定は %s',
      (status, expected) => {
        expect(isCurrentOrClosing(status)).toBe(expected);
      },
    );
  });
});
