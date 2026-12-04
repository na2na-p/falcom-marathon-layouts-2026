import { describe, expect, it, vi } from 'vitest';

import {
  catchInternal,
  respondAck,
} from '@/bundle/extension/respond';
import { createAckMock } from '@/bundle/extension/test-helpers';
import { appError } from '@/domain/shared/app-error';
import { err, ok } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';

describe('respondAck', () => {
  it('ack 未指定なら呼び出しを行わず安全に返る', () => {
    expect(() => {
      respondAck(undefined, ok({ value: 1 }));
    }).not.toThrow();
  });

  it('成功時は ack(null, Result.ok) を呼ぶ(err 第一引数は常に null・Result は第二引数)', () => {
    const { ack, spy } = createAckMock();
    const result = ok({ committed: true });
    respondAck(ack, result);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(null, result);
  });

  it('失敗時も ack(null, Result.err) を呼び業務エラーも Result 経由で返す', () => {
    const { ack, spy } = createAckMock();
    const result = err(appError('VALIDATION', 'invalid'));
    respondAck(ack, result);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(null, result);
  });
});

describe('catchInternal', () => {
  it('投げられた例外だけを一度通知し、通知側が投げても INTERNAL を返す', async () => {
    const cause = new Error('boom');
    const report = vi.fn(() => { throw new Error('report failed'); });
    const result = await catchInternal(() => Promise.reject(cause), 'infobar:set', { report });
    expect(report).toHaveBeenCalledExactlyOnceWith(cause, 'infobar:set');
    expect(result).toMatchObject({ success: false, error: { code: 'INTERNAL', cause } });
  });

  it.each(['VALIDATION', 'CONFLICT', 'NOT_FOUND', 'EXTERNAL'] as const)(
    '%s の Result は通知しない',
    async (code) => {
      const report = vi.fn();
      const original = err(appError(code, 'expected'));
      expect(await catchInternal(() => Promise.resolve(original), 'infobar:set', { report })).toBe(original);
      expect(report).not.toHaveBeenCalled();
    },
  );

  it('成功時は run の Result.ok をそのまま返す', async () => {
    const result = await catchInternal(
      () => Promise.resolve(ok({ value: 42 })),
      'TestHandler',
      NOOP_ERROR_REPORTER,
    );
    expect(result).toEqual(ok({ value: 42 }));
  });

  it('業務上の Result.err はそのまま伝播する(INTERNAL でラップしない)', async () => {
    const original = err(appError('VALIDATION', 'invalid input'));
    const result = await catchInternal(() => Promise.resolve(original), 'TestHandler', NOOP_ERROR_REPORTER);
    expect(result).toEqual(original);
  });

  it('想定外の例外を INTERNAL でラップして Result.error として返す', async () => {
    const cause = new Error('boom');
    const result = await catchInternal(() => {
      throw cause;
    }, 'TestHandler', NOOP_ERROR_REPORTER);
    expect(result.success).toBe(false);
    if (result.success) throw new Error('unreachable');
    expect(result.error.code).toBe('INTERNAL');
    expect(result.error.message).toContain('TestHandler');
    expect(result.error.cause).toBe(cause);
  });

  it('Promise 棄却(reject)も INTERNAL でラップする', async () => {
    const cause = new Error('rejected');
    const result = await catchInternal(() => Promise.reject(cause), 'TestHandler', NOOP_ERROR_REPORTER);
    expect(result.success).toBe(false);
    if (result.success) throw new Error('unreachable');
    expect(result.error.code).toBe('INTERNAL');
    expect(result.error.cause).toBe(cause);
  });
});
