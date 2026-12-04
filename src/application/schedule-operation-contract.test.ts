import { describe, expect, it } from 'vitest';

import { scheduleOverridePlanMessage } from '@/application/schedule-operation-contract';
import { isErr, isOk } from '@/domain/shared/result';

// schedule:overridePlan payload の tri-state 契約
// (undefined=変更しない / null=上書きの解除 / 値=上書きの設定) を schema 層で固定する。

describe('進行予定の上書き入力契約', () => {
  it('scheduledStartTime / prepTimeSeconds の null を解除意図として受理する', () => {
    const result = scheduleOverridePlanMessage.parse({
      gameId: 'g-1',
      scheduledStartTime: null,
      prepTimeSeconds: null,
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) throw new Error('unreachable');
    expect(result.data.scheduledStartTime).toBeNull();
    expect(result.data.prepTimeSeconds).toBeNull();
  });

  it('キー省略(undefined)を「変更しない」として受理する', () => {
    const result = scheduleOverridePlanMessage.parse({
      gameId: 'g-1',
      prepTimeSeconds: 30,
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) throw new Error('unreachable');
    expect(result.data.scheduledStartTime).toBeUndefined();
    expect(result.data.prepTimeSeconds).toBe(30);
  });

  it('値を指定した設定を受理する', () => {
    const result = scheduleOverridePlanMessage.parse({
      gameId: 'g-1',
      scheduledStartTime: '2026-06-21T15:00:00.000Z',
      prepTimeSeconds: 300,
    });
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) throw new Error('unreachable');
    expect(result.data.scheduledStartTime).toBe('2026-06-21T15:00:00.000Z');
    expect(result.data.prepTimeSeconds).toBe(300);
  });

  it('型違反(数値の時刻)は VALIDATION で拒否する', () => {
    const result = scheduleOverridePlanMessage.parse({
      gameId: 'g-1',
      scheduledStartTime: 123,
    });
    expect(isErr(result)).toBe(true);
    if (!isErr(result)) throw new Error('unreachable');
    expect(result.error.code).toBe('VALIDATION');
  });

  it('型違反(非整数・文字列の準備時間)は VALIDATION で拒否する', () => {
    const fractional = scheduleOverridePlanMessage.parse({
      gameId: 'g-1',
      prepTimeSeconds: 1.5,
    });
    expect(isErr(fractional)).toBe(true);
    if (!isErr(fractional)) throw new Error('unreachable');
    expect(fractional.error.code).toBe('VALIDATION');

    const stringPrep = scheduleOverridePlanMessage.parse({
      gameId: 'g-1',
      prepTimeSeconds: '300',
    });
    expect(isErr(stringPrep)).toBe(true);
    if (!isErr(stringPrep)) throw new Error('unreachable');
    expect(stringPrep.error.code).toBe('VALIDATION');
  });
});

