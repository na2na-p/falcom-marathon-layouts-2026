import * as Sentry from '@sentry/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SentryClientConfigDTO } from '@/application/sentry-client-config-contract';

vi.mock('@sentry/react', () => ({
  init: vi.fn(), globalHandlersIntegration: vi.fn(), linkedErrorsIntegration: vi.fn(),
}));

describe('dashboard の実行時エラー収集', () => {
  beforeEach(() => { vi.resetModules(); vi.clearAllMocks(); });

  it('未到着と空 DSN は無効で、遅れて届く設定で一度だけ初期化する', async () => {
    const { watchSentryClientConfig } = await import('@/bundle/dashboard/lib/sentry-client');
    const on = vi.fn<(event: 'change', handler: (value: SentryClientConfigDTO | undefined) => void) => void>();
    const off = vi.fn();
    using subscription = watchSentryClientConfig({ value: undefined, on, off });
    const handler = on.mock.calls[0]?.[1];
    if (handler === undefined) throw new Error('購読されていません');
    handler(undefined);
    handler({ dsn: '', environment: '', release: '' });
    expect(Sentry.init).not.toHaveBeenCalled();
    const config = { dsn: 'https://public@example.invalid/1', environment: 'staging', release: 'test-release' };
    handler(config);
    handler({ ...config, release: 'changed' });
    using second = watchSentryClientConfig({ value: config, on, off });
    expect(Sentry.init).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      ...config, sendDefaultPii: false, defaultIntegrations: false,
      dataCollection: {
        userInfo: false, cookies: false, httpHeaders: false, httpBodies: [],
        urlQueryParams: false, stackFrameVariables: false,
      },
    }));
    subscription[Symbol.dispose]();
    second[Symbol.dispose]();
    expect(off).toHaveBeenCalledWith('change', handler);
  });
});
