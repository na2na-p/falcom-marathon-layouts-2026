import * as Sentry from '@sentry/node';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSentryErrorReporter } from '@/infrastructure/error-reporting/sentry-error-reporter';
import { createSecretError, PUBLIC_MESSAGE, SECRET_MARKER, secretEventData } from '@/test/helpers/sentry-fixture';

vi.mock('@sentry/node', { spy: true });

const config = { dsn: 'https://public@example.invalid/1', environment: 'staging', release: 'test-release' };

const memoryTransport = async (): Promise<ReturnType<typeof vi.fn>> => {
  const send = vi.fn(() => Promise.resolve({}));
  const { init } = await vi.importActual<typeof Sentry>('@sentry/node');
  vi.mocked(Sentry.init).mockImplementation((options) => init({
    ...options,
    transport: (): { readonly send: typeof send; readonly flush: () => Promise<boolean> } => ({
      send, flush: () => Promise.resolve(true),
    }),
  }));
  return send;
};

describe('実 SDK のイベント送信', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('秘密値を封筒全体から除去し、公開情報と例外の診断情報を残す', async () => {
    const send = await memoryTransport();
    using reporter = createSentryErrorReporter(config, vi.fn());
    Sentry.setExtras(secretEventData.extra);
    Sentry.addBreadcrumb({ message: SECRET_MARKER });
    reporter.report(createSecretError(), 'projector');
    Sentry.captureEvent({ ...secretEventData, tags: { source: 'message' } });
    reporter.report(new Error(PUBLIC_MESSAGE), 'public');
    expect(await Sentry.flush(2000)).toBe(true);
    const serialized = JSON.stringify(send.mock.calls);
    expect(send).toHaveBeenCalledTimes(3);
    expect(serialized).toContain(`"value":"${PUBLIC_MESSAGE}"`);
    expect(serialized).toContain('TypeError');
    expect(serialized).toContain('接続失敗');
    expect(serialized).toContain('app.js');
    expect(serialized).toContain('filename');
    expect(serialized).not.toContain(SECRET_MARKER);
    expect(serialized).not.toContain('?code=');
    expect(serialized).not.toContain('#fragment');
    expect(serialized).not.toContain('payload');
    expect(serialized).not.toContain('breadcrumbs');
    vi.mocked(Sentry.init).mockRestore();
  });

  it('固定時刻で百件を超えるキーを巡回しても再送せず、期限後には送信を再開する', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(0);
    const send = await memoryTransport();
    using reporter = createSentryErrorReporter(config, vi.fn());
    const report = (source: string): void => { reporter.report(new Error('通信失敗'), source); };
    report('projector');
    report('projector');
    report('other');
    await Sentry.flush(2000);
    expect(send).toHaveBeenCalledTimes(2);
    const sources = ['projector', ...Array.from({ length: 105 }, (_, index) => `source-${index}`)];
    Array.from({ length: 4 }).forEach(() => { sources.forEach(report); });
    await Sentry.flush(2000);
    expect(send).toHaveBeenCalledTimes(100);
    sources.forEach((source) => {
      const occurrences = JSON.stringify(send.mock.calls).split(`"source":"${source}"`).length - 1;
      expect(occurrences).toBeLessThanOrEqual(1);
    });
    vi.setSystemTime(5 * 60 * 1000);
    sources.forEach(report);
    await Sentry.flush(2000);
    expect(send).toHaveBeenCalledTimes(200);
    expect(JSON.stringify(send.mock.calls).split('"source":"projector"')).toHaveLength(3);
    vi.mocked(Sentry.init).mockRestore();
  });
});
