import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AbortableDelay } from '@/infrastructure/abortable-delay';
import { delayWithAbort } from '@/infrastructure/abortable-delay';
import type { HttpFetch,
  RetryConfig } from '@/infrastructure/bgm/go-librespot-bgm-player-gateway';
import { createGoLibrespotBgmPlayerGateway } from '@/infrastructure/bgm/go-librespot-bgm-player-gateway';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';

type HttpResponseLike = Awaited<ReturnType<HttpFetch>>;

vi.mock('@/infrastructure/abortable-delay', { spy: true });
const { delayWithAbort: realDelay } =
  await vi.importActual<{ readonly delayWithAbort: typeof delayWithAbort }>('@/infrastructure/abortable-delay');
afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(delayWithAbort).mockRestore();
});

const createGateway = (
  config: Parameters<typeof createGoLibrespotBgmPlayerGateway>[0],
  retry: RetryConfig,
  httpFetch: HttpFetch,
  sleep?: typeof delayWithAbort,
): ReturnType<typeof createGoLibrespotBgmPlayerGateway> => {
  vi.stubGlobal('fetch', httpFetch);
  if (sleep !== undefined && sleep !== delayWithAbort) {
    vi.mocked(delayWithAbort).mockImplementation((ms, signal) =>
      ms === 5000 ? realDelay(ms, signal) : sleep(ms, signal));
  }
  return createGoLibrespotBgmPlayerGateway(config, retry);
};

const CONFIG = { apiBaseUrl: 'http://go-librespot:3678' } as const;
const NO_RETRY: RetryConfig = { errorReporter: NOOP_ERROR_REPORTER, maxAttempts: 1, baseDelayMs: 0 };
const RETRY: RetryConfig = { errorReporter: NOOP_ERROR_REPORTER, maxAttempts: 3, baseDelayMs: 300 };

// 200 OK + JSON body を返す HttpResponseLike。
const okResponse = (body: unknown): HttpResponseLike => ({
  ok: true,
  status: 200,
  json: () => Promise.resolve(body),
});

const errorResponse = (status: number): HttpResponseLike => ({
  ok: false,
  status,
  json: () => Promise.resolve({}),
});

// 待たない sleep(バックオフ遅延の記録のみ)。
const createSleepMock = (): ReturnType<typeof vi.fn<AbortableDelay>> => {
  const sleep = vi.fn<AbortableDelay>();
  sleep.mockResolvedValue(undefined);
  return sleep;
};

const STATUS_PLAYING = {
  volume: 32,
  volume_steps: 64,
  stopped: false,
  paused: false,
  track: {
    uri: 'spotify:track:0000000000000000000001',
    name: 'Song A',
    album_name: 'Album A',
    artist_names: ['Artist 1', 'Artist 2'],
  },
};

const LOADED_STATUS = {
  ...STATUS_PLAYING,
  context_uri: 'spotify:playlist:abc',
  repeat_context: false,
  shuffle_context: false,
};

const createFakeClock = (): Readonly<{
  advance: (ms: number) => Promise<void>;
  [Symbol.dispose]: () => void;
}> => {
  vi.useFakeTimers();
  return {
    advance: async (ms): Promise<void> => {
      await vi.advanceTimersByTimeAsync(ms);
    },
    [Symbol.dispose]: () => vi.useRealTimers(),
  };
};

describe('createGoLibrespotBgmPlayerGateway', () => {
  describe('fetchStatus', () => {
    it('GET /status を検証して playbackState/volumePercent/nowPlaying へ写像する', async () => {
      const httpFetch = vi.fn<HttpFetch>().mockResolvedValue(
        okResponse(STATUS_PLAYING),
      );
      const gateway = createGateway(
        CONFIG,
        NO_RETRY,
        httpFetch,
      );

      const result = await gateway.fetchStatus();

      expect(result.success).toBe(true);
      if (!result.success) return;
      expect(result.data.playbackState).toBe('playing');
      // 32 / 64 * 100 = 50。
      expect(result.data.volumePercent).toBe(50);
      expect(result.data.nowPlaying).toEqual({
        trackUri: 'spotify:track:0000000000000000000001',
        trackName: 'Song A',
        albumName: 'Album A',
        artistNames: ['Artist 1', 'Artist 2'],
      });
      expect(httpFetch).toHaveBeenCalledWith(
        'http://go-librespot:3678/status',
        expect.objectContaining({ method: 'GET' }),
      );
    });

    it('track.uri が欠けていても trackUri を空文字にして写像する(必須欠落を作らない)', async () => {
      const httpFetch = vi.fn<HttpFetch>().mockResolvedValue(
        okResponse({
          volume: 32,
          volume_steps: 64,
          track: {
            name: 'Song A',
            album_name: 'Album A',
            artist_names: ['Artist 1'],
          },
        }),
      );
      const gateway = createGateway(
        CONFIG,
        NO_RETRY,
        httpFetch,
      );

      const result = await gateway.fetchStatus();

      expect(result.success).toBe(true);
      if (!result.success) return;
      expect(result.data.nowPlaying?.trackUri).toBe('');
    });

    it('stopped:true は stopped・paused:true は paused へ写像する', async () => {
      const stopped = createGateway(
        CONFIG,
        NO_RETRY,
        vi
          .fn<HttpFetch>()
          .mockResolvedValue(
            okResponse({ volume: 0, volume_steps: 64, stopped: true }),
          ),
      );
      const stoppedResult = await stopped.fetchStatus();
      const paused = createGateway(
        CONFIG,
        NO_RETRY,
        vi
          .fn<HttpFetch>()
          .mockResolvedValue(
            okResponse({ volume: 10, volume_steps: 64, paused: true, track: null }),
          ),
      );

      const pausedResult = await paused.fetchStatus();

      expect(stoppedResult.success && stoppedResult.data.playbackState).toBe(
        'stopped',
      );
      expect(pausedResult.success && pausedResult.data.playbackState).toBe(
        'paused',
      );
      // track が null のときは nowPlaying=null。
      expect(pausedResult.success && pausedResult.data.nowPlaying).toBeNull();
    });

    it('volume_steps が 0 のときは 0 除算を避けて volumePercent=0 とする', async () => {
      const gateway = createGateway(
        CONFIG,
        NO_RETRY,
        vi
          .fn<HttpFetch>()
          .mockResolvedValue(okResponse({ volume: 5, volume_steps: 0 })),
      );

      const result = await gateway.fetchStatus();

      expect(result.success && result.data.volumePercent).toBe(0);
    });

    it('非 2xx は EXTERNAL エラーを返す(例外を投げない)', async () => {
      const gateway = createGateway(
        CONFIG,
        NO_RETRY,
        vi.fn<HttpFetch>().mockResolvedValue(errorResponse(503)),
      );

      const result = await gateway.fetchStatus();

      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error.code).toBe('EXTERNAL');
    });

    it('接続失敗(fetch reject)は EXTERNAL エラーを返す', async () => {
      const gateway = createGateway(
        CONFIG,
        NO_RETRY,
        vi.fn<HttpFetch>().mockRejectedValue(new Error('ECONNREFUSED')),
      );

      const result = await gateway.fetchStatus();

      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error.code).toBe('EXTERNAL');
    });
  });

  describe('リトライ', () => {
    it('一時失敗後に成功すれば指数バックオフでリトライして ok を返す', async () => {
      const httpFetch = vi.fn<HttpFetch>();
      httpFetch
        .mockRejectedValueOnce(new Error('一時失敗1'))
        .mockRejectedValueOnce(new Error('一時失敗2'))
        .mockResolvedValue(okResponse(STATUS_PLAYING));
      const sleep = createSleepMock();
      const gateway = createGateway(
        CONFIG,
        RETRY,
        httpFetch,
        sleep,
      );

      const result = await gateway.fetchStatus();

      expect(result.success).toBe(true);
      expect(httpFetch.mock.calls).toHaveLength(3);
      // baseDelayMs * 2^(n-1) = 300, 600。
      expect(sleep.mock.calls.map((call) => call[0])).toEqual([300, 600]);
    });

    it('全試行失敗時は throw せず EXTERNAL を返し試行回数分呼ぶ', async () => {
      const httpFetch = vi
        .fn<HttpFetch>()
        .mockRejectedValue(new Error('恒常的接続断'));
      const sleep = createSleepMock();
      const gateway = createGateway(
        CONFIG,
        RETRY,
        httpFetch,
        sleep,
      );

      const result = await gateway.fetchStatus();

      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error.code).toBe('EXTERNAL');
      expect(httpFetch.mock.calls).toHaveLength(3);
      expect(sleep.mock.calls).toHaveLength(2);
    });
  });

  describe('play', () => {
    it('POST /player/play へ uri を渡す', async () => {
      const httpFetch = vi.fn<HttpFetch>((url) =>
        Promise.resolve(okResponse(url.endsWith('/status') ? LOADED_STATUS : {})),
      );
      const gateway = createGateway(
        CONFIG,
        NO_RETRY,
        httpFetch,
      );

      const result = await gateway.play('spotify:playlist:abc', { repeat: false, shuffle: false });

      expect(result.success).toBe(true);
      expect(httpFetch).toHaveBeenNthCalledWith(
        1,
        'http://go-librespot:3678/player/play',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ uri: 'spotify:playlist:abc' }),
        }),
      );
      expect(httpFetch).toHaveBeenNthCalledWith(
        2,
        'http://go-librespot:3678/player/repeat_context',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ repeat_context: false }) }),
      );
      expect(httpFetch).toHaveBeenNthCalledWith(
        4,
        'http://go-librespot:3678/player/shuffle_context',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ shuffle_context: false }) }),
      );
      expect(httpFetch).toHaveBeenCalledTimes(5);
    });
  });

  it.each(['repeat', 'shuffle'] as const)('%s を明示値で切り替える', async (mode) => {
    const httpFetch = vi.fn<HttpFetch>().mockResolvedValue(okResponse({}));
    const gateway = createGateway(CONFIG, NO_RETRY, httpFetch);
    const result = mode === 'repeat' ? await gateway.setRepeat(false) : await gateway.setShuffle(false);
    expect(result.success).toBe(true);
    expect(httpFetch).toHaveBeenCalledWith(`http://go-librespot:3678/player/${mode}_context`,
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ [`${mode}_context`]: false }) }));
  });

  it('シャッフル設定の失敗は再生をやり直さず設定だけリトライする', async () => {
    const httpFetch = vi.fn<HttpFetch>()
      .mockResolvedValueOnce(okResponse({}))
      .mockResolvedValueOnce(okResponse({}))
      .mockResolvedValueOnce(okResponse(LOADED_STATUS))
      .mockResolvedValue(errorResponse(503));
    const gateway = createGateway(CONFIG, RETRY, httpFetch, createSleepMock());
    const result = await gateway.play('spotify:playlist:abc', { repeat: true, shuffle: true });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.message).toContain('シャッフル設定');
    expect(httpFetch.mock.calls.map((call) => call[0])).toEqual([
      'http://go-librespot:3678/player/play',
      'http://go-librespot:3678/player/repeat_context',
      'http://go-librespot:3678/status',
      'http://go-librespot:3678/player/shuffle_context',
      'http://go-librespot:3678/player/shuffle_context',
      'http://go-librespot:3678/player/shuffle_context',
    ]);
  });

  describe('previous', () => {
    it('POST /player/prev をボディなしで呼ぶ', async () => {
      const httpFetch = vi.fn<HttpFetch>().mockResolvedValue(okResponse({}));
      const gateway = createGateway(
        CONFIG,
        NO_RETRY,
        httpFetch,
      );

      const result = await gateway.previous();

      expect(result.success).toBe(true);
      expect(httpFetch).toHaveBeenCalledWith(
        'http://go-librespot:3678/player/prev',
        expect.objectContaining({ method: 'POST' }),
      );
      expect(httpFetch.mock.calls[0]?.[1]?.body).toBeUndefined();
    });

    it('非 2xx は EXTERNAL エラーを返す(例外を投げない)', async () => {
      const gateway = createGateway(
        CONFIG,
        NO_RETRY,
        vi.fn<HttpFetch>().mockResolvedValue(errorResponse(500)),
      );

      const result = await gateway.previous();

      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error.code).toBe('EXTERNAL');
    });
  });

  describe('playFrom', () => {
    it('POST /player/play へ uri と skip_to_uri を渡す', async () => {
      const httpFetch = vi.fn<HttpFetch>((url) =>
        Promise.resolve(okResponse(url.endsWith('/status') ? LOADED_STATUS : {})),
      );
      const gateway = createGateway(
        CONFIG,
        NO_RETRY,
        httpFetch,
      );

      const result = await gateway.playFrom(
        'spotify:playlist:abc',
        'spotify:track:0000000000000000000002',
        { repeat: false, shuffle: false },
      );

      expect(result.success).toBe(true);
      expect(httpFetch).toHaveBeenNthCalledWith(
        1,
        'http://go-librespot:3678/player/play',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            uri: 'spotify:playlist:abc',
            skip_to_uri: 'spotify:track:0000000000000000000002',
          }),
        }),
      );
      expect(httpFetch).toHaveBeenNthCalledWith(
        2,
        'http://go-librespot:3678/player/repeat_context',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ repeat_context: false }) }),
      );
      expect(httpFetch).toHaveBeenNthCalledWith(
        4,
        'http://go-librespot:3678/player/shuffle_context',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ shuffle_context: false }) }),
      );
      expect(httpFetch).toHaveBeenCalledTimes(5);
    });

    it('非 2xx は EXTERNAL エラーを返す(例外を投げない)', async () => {
      const gateway = createGateway(
        CONFIG,
        NO_RETRY,
        vi.fn<HttpFetch>().mockResolvedValue(errorResponse(404)),
      );

      const result = await gateway.playFrom(
        'spotify:playlist:abc',
        'spotify:track:0000000000000000000002',
        { repeat: false, shuffle: false },
      );

      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error.code).toBe('EXTERNAL');
    });
  });

  describe.each(['play', 'playFrom'] as const)('%s の再生開始', (operation) => {
    it('ループ設定の失敗時は再生をやり直さずループ設定だけをリトライする', async () => {
      const httpFetch = vi.fn<HttpFetch>()
        .mockResolvedValueOnce(okResponse({}))
        .mockResolvedValue(errorResponse(503));
      const sleep = createSleepMock();
      const gateway = createGateway(CONFIG, RETRY, httpFetch, sleep);

      const result = operation === 'play'
        ? await gateway.play('spotify:playlist:abc', { repeat: false, shuffle: false })
        : await gateway.playFrom('spotify:playlist:abc', 'spotify:track:abc', { repeat: false, shuffle: false });

      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error.code).toBe('EXTERNAL');
      expect(result.error.message).toContain('再生は開始しましたが、ループ設定');
      expect(httpFetch.mock.calls.map((call) => call[0])).toEqual([
        'http://go-librespot:3678/player/play',
        'http://go-librespot:3678/player/repeat_context',
        'http://go-librespot:3678/player/repeat_context',
        'http://go-librespot:3678/player/repeat_context',
      ]);
      expect(sleep.mock.calls.map((call) => call[0])).toEqual([300, 600]);
    });

    it('再生開始が失敗した場合はループを設定しない', async () => {
      const httpFetch = vi.fn<HttpFetch>().mockResolvedValue(errorResponse(503));
      const gateway = createGateway(CONFIG, NO_RETRY, httpFetch);

      const result = operation === 'play'
        ? await gateway.play('spotify:playlist:abc', { repeat: false, shuffle: false })
        : await gateway.playFrom('spotify:playlist:abc', 'spotify:track:abc', { repeat: false, shuffle: false });

      expect(result.success).toBe(false);
      expect(httpFetch).toHaveBeenCalledTimes(1);
      expect(httpFetch.mock.calls[0]?.[0]).toBe('http://go-librespot:3678/player/play');
    });
  });

  describe.each(['play', 'playFrom'] as const)('%s の読み込み確認', (operation) => {
    const uri = 'spotify:playlist:abc';
    const loaded = { ...STATUS_PLAYING, context_uri: uri, repeat_context: true, shuffle_context: true };
    const invoke = (
      gateway: ReturnType<typeof createGoLibrespotBgmPlayerGateway>,
    ): ReturnType<typeof gateway.play> =>
      operation === 'play'
        ? gateway.play(uri, { repeat: true, shuffle: true })
        : gateway.playFrom(uri, 'spotify:track:abc', { repeat: true, shuffle: true });

    it.each(['HTTP', 'JSON', 'リトライ待機', '読み込み待機後HTTP', '設定後HTTP'] as const)(
      '%s が停止しても期限内に設定確認エラーを返し再生をやり直さない',
      async (phase) => {
        using clock = createFakeClock();
        const completed = vi.fn<(result: Awaited<ReturnType<typeof invoke>>) => void>();
        const httpFetch = vi.fn<HttpFetch>((url, init) => {
          if (!url.endsWith('/status')) return Promise.resolve(okResponse({}));
          const stalled = (): Promise<never> => new Promise((_, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new Error('中断'));
            }, { once: true });
          });
          if (phase === 'リトライ待機') return Promise.resolve(errorResponse(503));
          if (phase === 'JSON') return Promise.resolve({ ...okResponse({}), json: stalled });
          return stalled();
        });
        if (phase === '設定後HTTP') {
          httpFetch.mockResolvedValueOnce(okResponse({})).mockResolvedValueOnce(okResponse({}))
            .mockResolvedValueOnce(okResponse(loaded));
        }
        if (phase === '読み込み待機後HTTP') {
          httpFetch
            .mockResolvedValueOnce(okResponse({}))
            .mockResolvedValueOnce(okResponse({}))
            .mockResolvedValueOnce(okResponse({ ...loaded, track: null }));
        }
        const gateway = createGateway(
          CONFIG,
          { errorReporter: NOOP_ERROR_REPORTER, maxAttempts: 3, baseDelayMs: 6000 },
          httpFetch,
          delayWithAbort,
        );

        const pending = invoke(gateway).then(completed);
        await clock.advance(4999);
        expect(completed).not.toHaveBeenCalled();
        await clock.advance(1);

        expect(completed).toHaveBeenCalledTimes(1);
        const result = completed.mock.calls[0]?.[0];
        expect(result?.success).toBe(false);
        if (result === undefined || result.success) return;
        expect(result.error.code).toBe('EXTERNAL');
        expect(result.error.message).toBe(
          '再生は開始しましたが、ループ/シャッフル設定を確認できませんでした',
        );
        await pending;
        expect(httpFetch.mock.calls.filter((call) => call[0].endsWith('/player/play'))).toHaveLength(1);
        expect(httpFetch.mock.calls.at(-1)?.[1]?.signal?.aborted).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
      },
    );

    it('ループ設定後に指定コンテキストの曲を確認し、シャッフル設定と設定値を確認する', async () => {
      using clock = createFakeClock();
      const httpFetch = vi.fn<HttpFetch>()
        .mockResolvedValueOnce(okResponse({}))
        .mockResolvedValueOnce(okResponse({}))
        .mockResolvedValueOnce(okResponse({ ...loaded, context_uri: 'spotify:playlist:old' }))
        .mockResolvedValueOnce(okResponse({ ...loaded, track: null }))
        .mockResolvedValueOnce(okResponse(loaded))
        .mockResolvedValueOnce(okResponse({}))
        .mockResolvedValueOnce(okResponse(loaded));
      const gateway = createGateway(CONFIG, NO_RETRY, httpFetch, createSleepMock());

      expect((await invoke(gateway)).success).toBe(true);
      await clock.advance(0);
      expect(vi.getTimerCount()).toBe(0);
      expect(httpFetch.mock.calls.map((call) => call[0].replace(CONFIG.apiBaseUrl, ''))).toEqual([
        '/player/play',
        '/player/repeat_context',
        '/status',
        '/status',
        '/status',
        '/player/shuffle_context',
        '/status',
      ]);
    });

    it('読み込みが完了しなければ再生をやり直さず設定確認エラーを返す', async () => {
      const httpFetch = vi.fn<HttpFetch>()
        .mockResolvedValueOnce(okResponse({}))
        .mockResolvedValue(okResponse({ ...loaded, context_uri: 'spotify:playlist:old' }));
      const gateway = createGateway(CONFIG, NO_RETRY, httpFetch, createSleepMock());
      const result = await invoke(gateway);

      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error.code).toBe('EXTERNAL');
      expect(result.error.message).toContain('ループ/シャッフル設定を確認できませんでした');
      expect(httpFetch.mock.calls.filter((call) => call[0].endsWith('/player/play'))).toHaveLength(1);
      const repeatCalls = httpFetch.mock.calls.filter((call) => call[0].endsWith('/player/repeat_context'));
      expect(repeatCalls).toHaveLength(1);
      expect(repeatCalls[0]?.[1]).toEqual(expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ repeat_context: true }),
      }));
      expect(httpFetch.mock.calls.some((call) => call[0].endsWith('/player/shuffle_context'))).toBe(false);
    });

    it('シャッフルが反映されなければ設定確認エラーを返す', async () => {
      const httpFetch = vi.fn<HttpFetch>()
        .mockResolvedValueOnce(okResponse({}))
        .mockResolvedValueOnce(okResponse({}))
        .mockResolvedValueOnce(okResponse(loaded))
        .mockResolvedValueOnce(okResponse({}))
        .mockResolvedValueOnce(okResponse({ ...loaded, shuffle_context: false }));
      const gateway = createGateway(CONFIG, NO_RETRY, httpFetch, createSleepMock());
      const result = await invoke(gateway);

      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error.code).toBe('EXTERNAL');
      expect(result.error.message).toContain('シャッフル設定を確認できませんでした');
    });
  });

  describe('setVolume', () => {
    it('GET /status の volume_steps を用いて % を絶対値へ換算し丸めて POST する', async () => {
      // /status: volume_steps=64。75% → round(0.75*64)=48。
      const httpFetch = vi.fn<HttpFetch>((url) =>
        Promise.resolve(
          url.endsWith('/status')
            ? okResponse({ volume: 10, volume_steps: 64 })
            : okResponse({}),
        ),
      );
      const gateway = createGateway(
        CONFIG,
        NO_RETRY,
        httpFetch,
      );

      const result = await gateway.setVolume(75);

      expect(result.success).toBe(true);
      expect(httpFetch).toHaveBeenCalledWith(
        'http://go-librespot:3678/player/volume',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ volume: 48 }),
        }),
      );
    });
  });
});
