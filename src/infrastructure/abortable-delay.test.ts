import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { delayWithAbort } from '@/infrastructure/abortable-delay';

describe('delayWithAbort', () => {
  describe('signal 未指定経路', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('ms 経過後に resolve する', async () => {
      const onResolve = vi.fn();
      const promise = delayWithAbort(100).then(onResolve);

      await vi.advanceTimersByTimeAsync(99);
      expect(onResolve).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      await promise;
      expect(onResolve).toHaveBeenCalledTimes(1);
    });
  });

  describe('signal abort 経路', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('signal が既に abort 済みなら即 reject する(setTimeout 不発)', async () => {
      const controller = new AbortController();
      controller.abort();
      await expect(delayWithAbort(100, controller.signal)).rejects.toThrow(
        DOMException,
      );
    });

    it('sleep 中に signal が abort されると即 reject し、後続のタイマー経過で resolve しない', async () => {
      const onResolve = vi.fn();
      const onReject = vi.fn();
      const controller = new AbortController();
      const promise = delayWithAbort(10_000, controller.signal).then(
        onResolve,
        onReject,
      );

      await vi.advanceTimersByTimeAsync(500);
      expect(onResolve).not.toHaveBeenCalled();
      expect(onReject).not.toHaveBeenCalled();

      controller.abort();
      await promise;
      expect(onReject).toHaveBeenCalledTimes(1);
      expect(onResolve).not.toHaveBeenCalled();

      // abort 後にタイマーが満了しても resolve は走らない(clearTimeout で解除済み)。
      await vi.advanceTimersByTimeAsync(20_000);
      expect(onResolve).not.toHaveBeenCalled();
      expect(onReject).toHaveBeenCalledTimes(1);
    });

    it('signal が abort されないまま ms 経過すると正常 resolve し、abort listener は剥がれている', async () => {
      const controller = new AbortController();
      const removeSpy = vi.spyOn(controller.signal, 'removeEventListener');
      const onResolve = vi.fn();
      const promise = delayWithAbort(50, controller.signal).then(onResolve);

      await vi.advanceTimersByTimeAsync(50);
      await promise;
      expect(onResolve).toHaveBeenCalledTimes(1);
      expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function));
    });
  });
});
