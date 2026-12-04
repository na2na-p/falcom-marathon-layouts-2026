import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RecalculateScheduledStartTimeUseCase } from '@/application/recalculate-scheduled-start-time-use-case';
import {
  createRecalculateScheduler,
  DEFAULT_RECALCULATE_INTERVAL_MS,
} from '@/bundle/extension/recalculate-scheduler';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';

// 共通の基準時刻(ISO 8601・UTC)。テスト中に dateNow から返す。
const NOW_AT_10S = '2026-06-21T10:00:10.000Z';

// UseCase の Mock。execute は Promise<Result<{warnings}, AppError>> を返す
// (post-triggers.test.ts と同パターンの最小モック)。
const buildMockUseCase = (
  responder: () => Promise<
    Result<{ readonly warnings: readonly string[] }, AppError>
  >,
): {
  readonly useCase: Pick<RecalculateScheduledStartTimeUseCase, 'execute'>;
  readonly executeMock: ReturnType<
    typeof vi.fn<
      (input: {
        readonly now: string;
      }) => Promise<Result<{ readonly warnings: readonly string[] }, AppError>>
    >
  >;
} => {
  const executeMock = vi.fn(responder);
  return {
    useCase: {
      execute: executeMock,
    },
    executeMock,
  };
};

const okResponder =
  (warnings: readonly string[] = []) =>
  (): Promise<Result<{ readonly warnings: readonly string[] }, AppError>> =>
    Promise.resolve(ok({ warnings }));

const errResponder =
  (message: string) =>
  (): Promise<Result<{ readonly warnings: readonly string[] }, AppError>> =>
    Promise.resolve(err(appError('INTERNAL', message)));

describe('createRecalculateScheduler', () => {
  describe('start / stop と setInterval/clearInterval の疎通', () => {
    it('start(10000) で setInterval(コールバック, 10000ms) が登録される', () => {
      const setIntervalSpy = vi.fn();
      const clearIntervalSpy = vi.fn();
      const { useCase } = buildMockUseCase(okResponder());

      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: setIntervalSpy,
        clearInterval: clearIntervalSpy,
        dateNow: () => NOW_AT_10S,
      });
      scheduler.start(10_000);

      expect(setIntervalSpy).toHaveBeenCalledTimes(1);
      expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), 10_000);
    });

    it('DEFAULT_RECALCULATE_INTERVAL_MS は 10 秒(10000ms)', () => {
      expect(DEFAULT_RECALCULATE_INTERVAL_MS).toBe(10_000);
    });

    it('stop() で clearInterval(handle) が呼ばれる', () => {
      const setIntervalSpy = vi.fn().mockReturnValue('handle-1');
      const clearIntervalSpy = vi.fn();
      const { useCase } = buildMockUseCase(okResponder());

      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: setIntervalSpy,
        clearInterval: clearIntervalSpy,
        dateNow: () => NOW_AT_10S,
      });
      scheduler.start(10_000);
      scheduler.stop();

      expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
      expect(clearIntervalSpy).toHaveBeenCalledWith('handle-1');
    });

    it('二重 stop() の二回目は clearInterval を再度呼ばない(no-op 防御)', () => {
      const setIntervalSpy = vi.fn().mockReturnValue('handle-1');
      const clearIntervalSpy = vi.fn();
      const { useCase } = buildMockUseCase(okResponder());

      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: setIntervalSpy,
        clearInterval: clearIntervalSpy,
        dateNow: () => NOW_AT_10S,
      });
      scheduler.start(10_000);
      scheduler.stop();
      scheduler.stop();

      expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
    });

    it('多重 start() は前ハンドルを clearInterval してから再起動する', () => {
      const setIntervalSpy = vi
        .fn()
        .mockReturnValueOnce('handle-1')
        .mockReturnValueOnce('handle-2');
      const clearIntervalSpy = vi.fn();
      const { useCase } = buildMockUseCase(okResponder());

      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: setIntervalSpy,
        clearInterval: clearIntervalSpy,
        dateNow: () => NOW_AT_10S,
      });
      scheduler.start(10_000);
      scheduler.start(10_000);

      expect(setIntervalSpy).toHaveBeenCalledTimes(2);
      expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
      expect(clearIntervalSpy).toHaveBeenCalledWith('handle-1');
    });
  });

  describe('Symbol.dispose による自動 stop', () => {
    it('using スコープを抜けると Symbol.dispose=stop が呼ばれ clearInterval が走る', () => {
      const setIntervalSpy = vi.fn().mockReturnValue('handle-dispose');
      const clearIntervalSpy = vi.fn();
      const { useCase } = buildMockUseCase(okResponder());

      // using ブロックで自動 dispose を観察する(TypeScript 5.2+ explicit resource management)。
      // ブロック退出時に Symbol.dispose が呼ばれ、stop と同等の clearInterval が走る。
      {
        using scheduler = createRecalculateScheduler({
          errorReporter: NOOP_ERROR_REPORTER,
          recalculateUseCase: useCase,
          setInterval: setIntervalSpy,
          clearInterval: clearIntervalSpy,
          dateNow: () => NOW_AT_10S,
        });
        scheduler.start(10_000);
        expect(setIntervalSpy).toHaveBeenCalledTimes(1);
        expect(clearIntervalSpy).not.toHaveBeenCalled();
      }
      expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
      expect(clearIntervalSpy).toHaveBeenCalledWith('handle-dispose');
    });

    it('Symbol.dispose の複数回呼び出しでも stop は一度だけ実行する', () => {
      const setIntervalSpy = vi.fn().mockReturnValue('handle-1');
      const clearIntervalSpy = vi.fn();
      const { useCase } = buildMockUseCase(okResponder());

      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: setIntervalSpy,
        clearInterval: clearIntervalSpy,
        dateNow: () => NOW_AT_10S,
      });

      scheduler.start(10_000);
      scheduler[Symbol.dispose]();
      scheduler[Symbol.dispose]();
      scheduler.stop();
      expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('定期実行のシナリオ(fake timers)', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('intervalMs(10秒) 経過ごとに recalculateUseCase.execute が呼ばれる', async () => {
      const { useCase, executeMock } = buildMockUseCase(okResponder());
      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow: () => NOW_AT_10S,
      });
      scheduler.start(10_000);

      await vi.advanceTimersByTimeAsync(10_000);
      expect(executeMock).toHaveBeenCalledTimes(1);
      expect(executeMock).toHaveBeenCalledWith({ now: NOW_AT_10S });

      // 続けて 2 周期(20 秒)進めると累計 3 回呼ばれる。
      await vi.advanceTimersByTimeAsync(20_000);
      expect(executeMock).toHaveBeenCalledTimes(3);
    });

    it('dateNow の戻り値が tick 毎の input.now として execute に渡される', async () => {
      const dateNow = vi
        .fn<() => string>()
        .mockReturnValueOnce('2026-06-21T10:00:10.000Z')
        .mockReturnValueOnce('2026-06-21T10:00:20.000Z');
      const { useCase, executeMock } = buildMockUseCase(okResponder());
      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow,
      });
      scheduler.start(10_000);

      await vi.advanceTimersByTimeAsync(10_000);
      expect(executeMock).toHaveBeenNthCalledWith(1, {
        now: '2026-06-21T10:00:10.000Z',
      });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(executeMock).toHaveBeenNthCalledWith(2, {
        now: '2026-06-21T10:00:20.000Z',
      });
    });

    it('stop() 後の tick は execute を呼ばない(タイマー停止)', async () => {
      const { useCase, executeMock } = buildMockUseCase(okResponder());
      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow: () => NOW_AT_10S,
      });
      scheduler.start(10_000);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(executeMock).toHaveBeenCalledTimes(1);

      scheduler.stop();
      await vi.advanceTimersByTimeAsync(50_000);
      expect(executeMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('logger による警告通知(SSOT 維持)', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('UseCase が Result.error を返したら logger.warn にエラーメッセージが流れる', async () => {
      const warn = vi.fn();
      const { useCase } = buildMockUseCase(errResponder('再計算失敗テスト'));
      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow: () => NOW_AT_10S,
        logger: { warn },
      });
      scheduler.start(10_000);
      await vi.advanceTimersByTimeAsync(10_000);

      expect(warn).toHaveBeenCalledTimes(1);
      const firstCall = warn.mock.calls[0];
      expect(firstCall?.[0]).toContain('再計算失敗テスト');
    });

    it('UseCase が warnings 付きで成功したら logger.warn に警告が流れる', async () => {
      const warn = vi.fn();
      const { useCase } = buildMockUseCase(
        okResponder(['EST 欠損: game-1', '準備時間欠損: game-2']),
      );
      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow: () => NOW_AT_10S,
        logger: { warn },
      });
      scheduler.start(10_000);
      await vi.advanceTimersByTimeAsync(10_000);

      expect(warn).toHaveBeenCalledTimes(1);
      const firstCall = warn.mock.calls[0];
      expect(firstCall?.[0]).toContain('EST 欠損: game-1');
      expect(firstCall?.[0]).toContain('準備時間欠損: game-2');
    });

    it('同じ warnings が 3 tick 続いても logger.warn は 1 回だけ呼ばれる', async () => {
      const warn = vi.fn();
      const { useCase } = buildMockUseCase(
        okResponder(['ゲーム game-1 の EST が取得できない']),
      );
      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow: () => NOW_AT_10S,
        logger: { warn },
      });
      scheduler.start(10_000);

      await vi.advanceTimersByTimeAsync(30_000);

      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('warnings の内容が変わった tick では再び logger.warn が呼ばれる', async () => {
      const warn = vi.fn();
      const responder = vi
        .fn(okResponder())
        .mockImplementationOnce(
          okResponder(['ゲーム game-1 の EST が取得できない']),
        )
        .mockImplementationOnce(
          okResponder(['ゲーム game-2 の EST が取得できない']),
        );
      const { useCase } = buildMockUseCase(responder);
      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow: () => NOW_AT_10S,
        logger: { warn },
      });
      scheduler.start(10_000);

      await vi.advanceTimersByTimeAsync(20_000);

      expect(warn).toHaveBeenCalledTimes(2);
    });

    it('warnings が空になった後に同じ warnings が再発したら logger.warn が再び呼ばれる', async () => {
      const warn = vi.fn();
      const responder = vi
        .fn(okResponder())
        .mockImplementationOnce(
          okResponder(['ゲーム game-1 の EST が取得できない']),
        )
        .mockImplementationOnce(okResponder([]))
        .mockImplementationOnce(
          okResponder(['ゲーム game-1 の EST が取得できない']),
        );
      const { useCase } = buildMockUseCase(responder);
      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow: () => NOW_AT_10S,
        logger: { warn },
      });
      scheduler.start(10_000);

      await vi.advanceTimersByTimeAsync(30_000);

      expect(warn).toHaveBeenCalledTimes(2);
    });

    it('Result.error は同じ内容でも毎 tick logger.warn に流れる', async () => {
      const warn = vi.fn();
      const { useCase } = buildMockUseCase(errResponder('再計算失敗テスト'));
      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow: () => NOW_AT_10S,
        logger: { warn },
      });
      scheduler.start(10_000);

      await vi.advanceTimersByTimeAsync(30_000);

      expect(warn).toHaveBeenCalledTimes(3);
    });

    it('stop() してから start() すると最初の同じ warnings が logger.warn に流れる', async () => {
      const warn = vi.fn();
      const { useCase } = buildMockUseCase(
        okResponder(['ゲーム game-1 の EST が取得できない']),
      );
      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow: () => NOW_AT_10S,
        logger: { warn },
      });
      scheduler.start(10_000);
      await vi.advanceTimersByTimeAsync(10_000);
      scheduler.stop();
      scheduler.start(10_000);
      await vi.advanceTimersByTimeAsync(10_000);

      expect(warn).toHaveBeenCalledTimes(2);
    });

    it('UseCase が warnings 空の ok を返したら logger.warn は呼ばれない', async () => {
      const warn = vi.fn();
      const { useCase } = buildMockUseCase(okResponder([]));
      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow: () => NOW_AT_10S,
        logger: { warn },
      });
      scheduler.start(10_000);
      await vi.advanceTimersByTimeAsync(10_000);

      expect(warn).not.toHaveBeenCalled();
    });

    it('logger 未指定時に Result.error が返っても tick は継続する(サイレント)', async () => {
      const { useCase, executeMock } = buildMockUseCase(
        errResponder('error-no-logger'),
      );
      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow: () => NOW_AT_10S,
      });
      scheduler.start(10_000);

      await vi.advanceTimersByTimeAsync(10_000);
      await vi.advanceTimersByTimeAsync(10_000);

      // logger なしでも例外で潰れず周期実行が継続することを execute 回数で確認。
      expect(executeMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('stop 後の inflight Promise の logger 着地防止', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    // 開発側で resolve タイミングを後から制御するための pending Promise factory。
    // stop() の前後どちらの時点で UseCase が resolve するかを精密に観測できる。
    const buildDeferred = <T>(): {
      readonly promise: Promise<T>;
      readonly resolve: (value: T) => void;
      readonly reject: (cause: unknown) => void;
    } => {
      const deferred: {
        resolve: (value: T) => void;
        reject: (cause: unknown) => void;
      } = {
        resolve: () => undefined,
        reject: () => undefined,
      };
      const promise = new Promise<T>((resolve, reject) => {
        // eslint-disable-next-line functional/immutable-data -- テスト fixture: deferred の resolve/reject を後から呼ぶための保存
        deferred.resolve = resolve;
        // eslint-disable-next-line functional/immutable-data -- テスト fixture: deferred の resolve/reject を後から呼ぶための保存
        deferred.reject = reject;
      });
      return { promise, resolve: deferred.resolve, reject: deferred.reject };
    };

    it('stop() 後に UseCase が Result.error を resolve しても logger.warn は呼ばれない', async () => {
      const deferred = buildDeferred<
        Result<{ readonly warnings: readonly string[] }, AppError>
      >();
      const warn = vi.fn();
      const { useCase } = buildMockUseCase(() => deferred.promise);
      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow: () => NOW_AT_10S,
        logger: { warn },
      });
      scheduler.start(10_000);
      await vi.advanceTimersByTimeAsync(10_000);

      // tick 開始だが UseCase の Promise はまだ pending(deferred).
      scheduler.stop();

      // stop 後に Promise が resolve(error) しても、scheduler 内 AbortController で
      // logger には届かない。
      deferred.resolve(err(appError('INTERNAL', '停止後に着地したエラー')));
      // microtask flush 用に 0ms 進める(.then が走るタイミングを確実に呼び切る)。
      await vi.advanceTimersByTimeAsync(0);

      expect(warn).not.toHaveBeenCalled();
    });

    it('stop() 後に UseCase が想定外例外で reject しても logger.warn は呼ばれない', async () => {
      const deferred = buildDeferred<
        Result<{ readonly warnings: readonly string[] }, AppError>
      >();
      const warn = vi.fn();
      const { useCase } = buildMockUseCase(() => deferred.promise);
      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow: () => NOW_AT_10S,
        logger: { warn },
      });
      scheduler.start(10_000);
      await vi.advanceTimersByTimeAsync(10_000);

      scheduler.stop();
      deferred.reject(new Error('停止後に着地した想定外例外'));
      await vi.advanceTimersByTimeAsync(0);

      expect(warn).not.toHaveBeenCalled();
    });

    it('stop() 後に UseCase が warnings 付き ok を resolve しても logger.warn は呼ばれない', async () => {
      const deferred = buildDeferred<
        Result<{ readonly warnings: readonly string[] }, AppError>
      >();
      const warn = vi.fn();
      const { useCase } = buildMockUseCase(() => deferred.promise);
      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: useCase,
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow: () => NOW_AT_10S,
        logger: { warn },
      });
      scheduler.start(10_000);
      await vi.advanceTimersByTimeAsync(10_000);

      scheduler.stop();
      deferred.resolve(ok({ warnings: ['停止後に着地した警告'] }));
      await vi.advanceTimersByTimeAsync(0);

      expect(warn).not.toHaveBeenCalled();
    });

    it('多重 start で前 run の inflight Promise の logger 着地も抑制される', async () => {
      const first = buildDeferred<
        Result<{ readonly warnings: readonly string[] }, AppError>
      >();
      const second = buildDeferred<
        Result<{ readonly warnings: readonly string[] }, AppError>
      >();
      const warn = vi.fn();
      const executeMock = vi
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise);
      const scheduler = createRecalculateScheduler({
        errorReporter: NOOP_ERROR_REPORTER,
        recalculateUseCase: {
          execute: executeMock,
        },
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        dateNow: () => NOW_AT_10S,
        logger: { warn },
      });
      scheduler.start(10_000);
      await vi.advanceTimersByTimeAsync(10_000);
      // 多重 start で前 run の controller を abort し、新 controller で再起動。
      scheduler.start(10_000);

      // 前 run の Promise が遅れて resolve(error)しても logger には届かない。
      first.resolve(err(appError('INTERNAL', '前 run の遅延着地')));
      await vi.advanceTimersByTimeAsync(0);
      expect(warn).not.toHaveBeenCalled();

      // 新 run の正常 tick は引き続き logger.warn を通すことを念のため確認。
      await vi.advanceTimersByTimeAsync(10_000);
      second.resolve(ok({ warnings: ['新 run の警告'] }));
      await vi.advanceTimersByTimeAsync(0);
      expect(warn).toHaveBeenCalledTimes(1);
      const firstCall = warn.mock.calls[0];
      expect(firstCall?.[0]).toContain('新 run の警告');
    });
  });
});
