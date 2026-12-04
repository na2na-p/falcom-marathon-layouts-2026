import * as Sentry from '@sentry/react';

import type { ClientReplicantLike } from '@/application/replicant-subscription';
import type { SentryClientConfigDTO } from '@/application/sentry-client-config-contract';
import { createSentryEventFilter } from '@/infrastructure/error-reporting/sentry-event-filter';

const state = { initialized: false };

export const watchSentryClientConfig = (
  replicant: ClientReplicantLike<SentryClientConfigDTO>,
): Disposable => {
  const initialize = (config: SentryClientConfigDTO | undefined): void => {
    if (state.initialized || config === undefined || config.dsn.trim() === '') return;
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
        integrations: [Sentry.globalHandlersIntegration(), Sentry.linkedErrorsIntegration()],
      });
      // eslint-disable-next-line functional/immutable-data -- iframe ごとに一度だけ SDK を初期化する
      state.initialized = true;
    } catch {
      // 設定や SDK の失敗で画面の描画を止めない。
    }
  };
  replicant.on('change', initialize);
  initialize(replicant.value);
  return { [Symbol.dispose]: (): void => { replicant.off('change', initialize); } };
};

const reportReactError = (error: unknown, source: string): void => {
  if (!state.initialized) return;
  try {
    Sentry.captureException(error instanceof Error ? error : new Error('想定外の例外'), { tags: { source } });
  } catch {
    // 通知失敗で React のローカル報告を妨げない。
  }
};

const reportGlobalError = (error: unknown): void => {
  if (typeof reportError === 'function') {
    reportError(error);
    return;
  }
  const event = new ErrorEvent('error', {
    cancelable: true, bubbles: true, error,
    message: error instanceof Error ? error.message : String(error),
  });
  if (window.dispatchEvent(event)) console.error(error);
};

export const reactErrorHandlers = {
  onUncaughtError: (error: unknown): void => {
    reportReactError(error, 'react-uncaught');
    reportGlobalError(error);
  },
  onCaughtError: (error: unknown): void => {
    reportReactError(error, 'react-caught');
    console.error(error);
  },
  onRecoverableError: (error: unknown): void => {
    reportReactError(error, 'react-recoverable');
    reportGlobalError(error);
  },
};
