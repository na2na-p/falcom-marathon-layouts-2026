import { afterEach, expect, it, vi } from 'vitest';

import { createSpotifyHttpClient } from '@/infrastructure/spotify/spotify-http';
import { SECRET_MARKER } from '@/test/helpers/sentry-fixture';

afterEach(() => { vi.unstubAllGlobals(); });

it('Spotify 通信例外は許可した原因だけをレポーターへ渡す', async () => {
  const report = vi.fn();
  const cause = new TypeError(`Authorization: Bearer ${SECRET_MARKER}`, {
    cause: { code: 'ECONNRESET', message: SECRET_MARKER },
  });
  vi.stubGlobal('fetch', () => Promise.reject(cause));
  const client = createSpotifyHttpClient({ errorReporter: { report } });
  const result = await client.send('https://example.invalid', { method: 'GET' }, '取得');
  expect(result.success).toBe(false);
  expect(report).toHaveBeenCalledExactlyOnceWith(expect.any(Error), 'spotify-http');
  expect(report.mock.calls[0]?.[0]).toHaveProperty('message', 'TypeError: ECONNRESET');
  expect(JSON.stringify(report.mock.calls)).not.toContain(SECRET_MARKER);
});
