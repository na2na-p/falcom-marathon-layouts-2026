import * as Sentry from '@sentry/node';

import type { ErrorReporter } from '@/infrastructure/error-reporting/error-reporter';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { createSentryEventFilter } from '@/infrastructure/error-reporting/sentry-event-filter';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';

type SentryConfig = {
  readonly dsn: string;
  readonly environment: string;
  readonly release: string;
};

export const createSentryErrorReporter = (
  config: SentryConfig,
  warn: (message: string) => void,
): ErrorReporter & Disposable => {
  const disabled = { ...NOOP_ERROR_REPORTER, [Symbol.dispose]: (): void => undefined };
  if (config.dsn.trim() === '') return disabled;
  try {
    Sentry.init({
      ...config,
      // SDK 11 の収集制御は dataCollection で指定する。
      ...{
        sendDefaultPii: false,
        dataCollection: {
          userInfo: false,
          cookies: false,
          httpHeaders: false,
          httpBodies: [],
          urlQueryParams: false,
          stackFrameVariables: false,
        },
      },
      beforeSend: createSentryEventFilter(),
      defaultIntegrations: false,
      sendClientReports: false,
      integrations: [
        Sentry.onUncaughtExceptionIntegration(), Sentry.onUnhandledRejectionIntegration(),
        Sentry.linkedErrorsIntegration(),
      ],
    });
  } catch {
    warn('Sentry の初期化に失敗しました。エラー収集を無効化します');
    return disabled;
  }
  const closed: MutableRef<boolean> = { current: false };
  return {
    report: (error, source): void => {
      if (closed.current) return;
      try {
        // 任意オブジェクトを渡すと SDK がその内容を extra に展開するため、例外だけを渡す。
        Sentry.captureException(error instanceof Error ? error : new Error('想定外の例外'), { tags: { source } });
      } catch {
        // SDK の失敗を配信処理へ伝播させない。
      }
    },
    [Symbol.dispose]: (): void => {
      if (closed.current) return;
      // eslint-disable-next-line functional/immutable-data -- 終了処理の多重実行を防ぐ内部状態
      closed.current = true;
      try {
        void Sentry.close(2000).catch(() => { warn('Sentry の終了処理に失敗しました'); });
      } catch {
        warn('Sentry の終了処理に失敗しました');
      }
    },
  };
};
