// go-librespot の WebSocket /events を購読する client。受信 JSON を zod で検証して型付きイベントへ
// 正規化し、購読者(projector)へ通知する。接続確立/切断も connected 状態として通知する。
// 切断時は指数バックオフ(baseDelayMs=300・上限 30 秒)で無限に再接続する
// (外部プロセス=go-librespot コンテナの再起動待ちのため上限リトライ回数は設けない)。

import { WebSocket } from 'ws';

import type { BgmStatusChange } from '@/application/bgm-status-change';
import { translateGoLibrespotEvent } from '@/infrastructure/bgm/go-librespot-bgm-status-translator';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';

// client → 購読者への通知契約。
type BgmEventsClientListener = {
  readonly onEvent: (event: BgmStatusChange) => void;
  readonly onConnectedChange: (connected: boolean) => void;
};

// ws WebSocket を隔離する socket ハンドル。close のみを外部契約に持つ。
type EventSocket = {
  readonly close: () => void;
};

type EventSocketFactory = (
  url: string,
  handlers: {
    readonly onOpen: () => void;
    readonly onMessage: (data: string) => void;
    readonly onClose: () => void;
    readonly onError: (cause: unknown) => void;
  },
) => EventSocket;

type GoLibrespotEventsClientLogger = {
  readonly warn: (message: string) => void;
};

type GoLibrespotEventsClientDeps = ErrorReportingDeps & {
  readonly wsUrl: string;
  readonly listener: BgmEventsClientListener;
  readonly logger?: GoLibrespotEventsClientLogger;
};

type GoLibrespotEventsClient = Disposable & {
  readonly start: () => void;
  readonly stop: () => void;
};

// 再接続バックオフ: baseDelayMs=300・上限 30 秒。外部プロセス復帰待ちのため無限リトライ。
const BASE_DELAY_MS = 300;
const MAX_DELAY_MS = 30_000;

const backoffDelayMs = (attempt: number): number =>
  Math.min(BASE_DELAY_MS * 2 ** attempt, MAX_DELAY_MS);

const defaultSocketFactory: EventSocketFactory = (url, handlers) => {
  const socket = new WebSocket(url);
  socket.on('open', () => {
    handlers.onOpen();
  });
  socket.on('message', (data: unknown) => {
    // ws の RawData(Buffer/ArrayBuffer/Buffer[])は文字列化して JSON パーサへ渡す。
    handlers.onMessage(String(data));
  });
  socket.on('close', () => {
    handlers.onClose();
  });
  socket.on('error', (cause: unknown) => {
    handlers.onError(cause);
  });
  return {
    close: (): void => {
      socket.close();
    },
  };
};

export const createGoLibrespotEventsClient = (
  deps: GoLibrespotEventsClientDeps,
): GoLibrespotEventsClient => {
  const createSocket = defaultSocketFactory;
  const scheduleTimer =
    ((callback: () => void, ms: number): ReturnType<typeof setTimeout> =>
      setTimeout(callback, ms));
  const cancelTimer =
    ((handle: ReturnType<typeof setTimeout>): void => {
      clearTimeout(handle);
    });

  const socketRef: MutableRef<EventSocket | undefined> = { current: undefined };
  const timerRef: MutableRef<ReturnType<typeof setTimeout> | undefined> = {
    current: undefined,
  };
  const attemptRef: MutableRef<number> = { current: 0 };
  const stoppedRef: MutableRef<boolean> = { current: false };

  const clearReconnectTimer = (): void => {
    if (timerRef.current === undefined) return;
    cancelTimer(timerRef.current);
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 再接続タイマー参照解除
    timerRef.current = undefined;
  };

  const scheduleReconnect = (): void => {
    if (stoppedRef.current) return;
    const delay = backoffDelayMs(attemptRef.current);
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 再接続試行回数の加算
    attemptRef.current = attemptRef.current + 1;
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 再接続タイマー保持
    timerRef.current = scheduleTimer(() => {
      // eslint-disable-next-line functional/immutable-data -- 内部状態: 発火済みタイマー参照のクリア
      timerRef.current = undefined;
      connect();
    }, delay);
  };

  const connect = (): void => {
    if (stoppedRef.current) return;
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 現行 socket 参照の更新
    socketRef.current = createSocket(deps.wsUrl, {
      onOpen: () => {
        // eslint-disable-next-line functional/immutable-data -- 内部状態: 接続成功でバックオフを初期化
        attemptRef.current = 0;
        deps.listener.onConnectedChange(true);
      },
      onMessage: (data) => {
        const event = translateGoLibrespotEvent(safeJsonParse(data));
        if (event !== null) deps.listener.onEvent(event);
      },
      onClose: () => {
        // eslint-disable-next-line functional/immutable-data -- 内部状態: 切断で現行 socket を破棄
        socketRef.current = undefined;
        deps.listener.onConnectedChange(false);
        scheduleReconnect();
      },
      onError: (cause) => {
        reportSafely(deps.errorReporter, cause, 'go-librespot-events-client');
        // error 後は ws が close も発火する。ここでは観測ログのみ(再接続は onClose に集約)。
        const message = cause instanceof Error ? cause.message : String(cause);
        deps.logger?.warn(`go-librespot-events-client: 接続エラー ${message}`);
      },
    });
  };

  const stop = (): void => {
    if (stoppedRef.current) return;
    // eslint-disable-next-line functional/immutable-data -- 内部状態: stop フラグで再接続を止める
    stoppedRef.current = true;
    clearReconnectTimer();
    if (socketRef.current !== undefined) {
      socketRef.current.close();
      // eslint-disable-next-line functional/immutable-data -- 内部状態: socket 参照解除
      socketRef.current = undefined;
    }
  };

  return {
    start: (): void => {
      if (stoppedRef.current) return;
      connect();
    },
    stop,
    [Symbol.dispose]: stop,
  };
};

// JSON.parse は不正入力で throw するため unknown を返す safe wrapper に包む(parse 側が null 判定)。
const safeJsonParse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
