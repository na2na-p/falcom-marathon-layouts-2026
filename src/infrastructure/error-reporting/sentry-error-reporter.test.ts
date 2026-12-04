import * as Sentry from '@sentry/node';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createSentryErrorReporter } from '@/infrastructure/error-reporting/sentry-error-reporter';

vi.mock('@sentry/node', () => ({
  init: vi.fn(), captureException: vi.fn(), close: vi.fn(() => Promise.resolve(true)),
  linkedErrorsIntegration: vi.fn(), onUncaughtExceptionIntegration: vi.fn(), onUnhandledRejectionIntegration: vi.fn(),
}));

const config = { dsn: 'https://public@example.invalid/1', environment: 'staging', release: 'test-release' };

describe('サーバのエラー収集', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('DSN が空なら初期化も送信も終了処理も行わない', () => {
    using reporter = createSentryErrorReporter({ ...config, dsn: '' }, vi.fn());
    reporter.report(new Error('ignored'), 'test');
    reporter[Symbol.dispose]();
    expect(Sentry.init).not.toHaveBeenCalled();
    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(Sentry.close).not.toHaveBeenCalled();
  });

  it('設定を初期化へ渡し、余分なデータなしで通知して終了時に flush する', () => {
    using reporter = createSentryErrorReporter(config, vi.fn());
    const cause = new Error('unexpected');
    reporter.report(cause, 'projector');
    expect(Sentry.init).toHaveBeenCalledWith(expect.objectContaining({
      ...config, sendDefaultPii: false, defaultIntegrations: false,
      dataCollection: {
        userInfo: false, cookies: false, httpHeaders: false, httpBodies: [],
        urlQueryParams: false, stackFrameVariables: false,
      },
    }));
    expect(Sentry.captureException).toHaveBeenCalledExactlyOnceWith(cause, { tags: { source: 'projector' } });
    reporter[Symbol.dispose]();
    reporter[Symbol.dispose]();
    expect(Sentry.close).toHaveBeenCalledExactlyOnceWith(2000);
  });

  it('初期化や送信の失敗でアプリケーションを止めない', () => {
    vi.mocked(Sentry.init).mockImplementationOnce(() => { throw new Error('init failed'); });
    using disabled = createSentryErrorReporter(config, vi.fn());
    expect(() => { disabled.report(new Error('ignored'), 'test'); }).not.toThrow();
    using reporter = createSentryErrorReporter(config, vi.fn());
    vi.mocked(Sentry.captureException).mockImplementationOnce(() => { throw new Error('capture failed'); });
    expect(() => { reporter.report(new Error('boom'), 'test'); }).not.toThrow();
  });
});
