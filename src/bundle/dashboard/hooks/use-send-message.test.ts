import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { infoBarSetMessage } from '@/application/info-bar-settings-contract';
import { masterImportMessage } from '@/application/master-catalog-import-contract';
import { useMessageOperation } from '@/bundle/dashboard/hooks/use-send-message';
import { appError } from '@/domain/shared/app-error';
import { err, ok } from '@/domain/shared/result';
import { createMessageTransportMock } from '@/test/message-transport-mock';

afterEach(() => {
  cleanup();
});

// テスト用 deferred (ack の resolve を後から発火するためのヘルパー)。
// Promise の resolve は new Promise のコールバック内でしか取れず、closure 経由で
// 受け取るために local let を 1 つだけ使う (functional/no-let の局所例外)。
const buildAckDeferred = <T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} => {
  // eslint-disable-next-line functional/no-let -- Promise resolver の窓口を closure 経由で取り出す
  let resolveFn: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve) => {
    resolveFn = resolve;
  });
  if (resolveFn === undefined) {
    throw new Error('Promise resolver が同期初期化されませんでした');
  }
  return { promise, resolve: resolveFn };
};

describe('useMessageOperation', () => {
  it('初期 state は idle で send 呼出後 pending→settled(成功)に遷移する', async () => {
    const { transport: mockSend, send } = createMessageTransportMock();
    send.mockResolvedValue(ok({ applied: true }));
    const { result } = renderHook(() =>
      useMessageOperation(mockSend, infoBarSetMessage),
    );
    expect(result.current.state.kind).toBe('idle');

    await act(async () => {
      await result.current.send({ mode: 'parallel', items: [] });
    });

    await waitFor(() => {
      expect(result.current.state.kind).toBe('settled');
    });
    const state = result.current.state;
    if (state.kind === 'settled') {
      expect(state.result.success).toBe(true);
      if (state.result.success) {
        expect(state.result.data).toEqual({ applied: true });
      }
    }
  });

  it('ack が err の場合は settled(失敗)を保持する', async () => {
    const { transport: mockSend, send } = createMessageTransportMock();
    send.mockResolvedValue(err(appError('VALIDATION', 'bad payload')));
    const { result } = renderHook(() =>
      useMessageOperation(mockSend, infoBarSetMessage),
    );
    await act(async () => {
      await result.current.send({ mode: 'parallel', items: [] });
    });
    const state = result.current.state;
    expect(state.kind).toBe('settled');
    if (state.kind === 'settled') {
      expect(state.result.success).toBe(false);
      if (!state.result.success) {
        expect(state.result.error.code).toBe('VALIDATION');
      }
    }
  });

  it('sendMessage が例外を投げた場合は INTERNAL の Result.error に倒す', async () => {
    const { transport: mockSend, send } = createMessageTransportMock();
    send.mockImplementation(() => { throw new Error('boom'); });
    const { result } = renderHook(() =>
      useMessageOperation(mockSend, masterImportMessage),
    );
    await act(async () => {
      await result.current.send({ mode: 'diff' });
    });
    const state = result.current.state;
    expect(state.kind).toBe('settled');
    if (state.kind === 'settled' && !state.result.success) {
      expect(state.result.error.code).toBe('INTERNAL');
    }
  });

  it('inFlight は idle 時 false で send 呼出後は ack 待ち中 true・ack 後 false に戻る', async () => {
    const deferred = buildAckDeferred<ReturnType<typeof ok>>();
    const { transport: mockSend, send } = createMessageTransportMock();
    send.mockReturnValue(deferred.promise);
    const { result } = renderHook(() =>
      useMessageOperation(mockSend, infoBarSetMessage),
    );

    expect(result.current.inFlight).toBe(false);

    // send の戻り Promise は ack が resolve するまで決して fullfill しないため、
    // 同じ act ブロック内では待たない (微妙な microtask 順で pending を観測する)。
    await act(async () => {
      void result.current.send({ mode: 'parallel', items: [] });
      // pendingAck の setState 反映を 1 microtask 待つ。
      await Promise.resolve();
    });
    expect(result.current.inFlight).toBe(true);
    expect(result.current.state.kind).toBe('pending');

    // ack を解決 → settled で inFlight が false に戻る (act が flush を保証)。
    await act(async () => {
      deferred.resolve(ok({ applied: true }));
      // microtask を 1 つ消化させて settledAck の setState 反映を待つ。
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.inFlight).toBe(false);
    });
    expect(result.current.state.kind).toBe('settled');
  });

  it('inFlight 中の二重 send は ignore され sendMessage は 1 回しか呼ばれない (連打抑止)', async () => {
    const deferred = buildAckDeferred<ReturnType<typeof ok>>();
    const { transport, send: mock } = createMessageTransportMock();
    mock.mockReturnValue(deferred.promise);
    const { result } = renderHook(() =>
      useMessageOperation(
        transport,
        infoBarSetMessage,
      ),
    );

    await act(async () => {
      void result.current.send({ mode: 'parallel', items: [] });
      await Promise.resolve();
    });
    expect(mock).toHaveBeenCalledTimes(1);
    expect(result.current.inFlight).toBe(true);

    // 2 回目の send は inFlight 中なので無視 → INTERNAL の err を即返す。
    // inFlight ガードは早期 return なので state を変えない (act でラップしなくてよい)。
    const secondResult = await result.current.send({ mode: 'parallel', items: ['告知'] });
    expect(mock).toHaveBeenCalledTimes(1);
    expect(secondResult.success).toBe(false);
    if (!secondResult.success) {
      expect(secondResult.error.code).toBe('INTERNAL');
      expect(secondResult.error.message).toContain('完了していない');
    }

    // 最初の ack を解決 → クリーンアップ。
    await act(async () => {
      deferred.resolve(ok({ applied: true }));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.inFlight).toBe(false);
    });
  });
});
