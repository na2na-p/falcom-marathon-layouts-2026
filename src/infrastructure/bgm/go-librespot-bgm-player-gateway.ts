import type { BgmPlaybackModesDTO } from '@/application/bgm-playback-read-contract';
import type {
  BgmPlayerGateway,
  BgmPlayerStatus,
} from '@/application/bgm-player-gateway';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';
import type { AbortableDelay } from '@/infrastructure/abortable-delay';
import { delayWithAbort } from '@/infrastructure/abortable-delay';
import {
  goLibrespotStatusSchema,
  translateGoLibrespotStatus,
} from '@/infrastructure/bgm/go-librespot-bgm-status-translator';
import type { GoLibrespotStatus } from '@/infrastructure/bgm/go-librespot-bgm-status-translator';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';

type HttpResponseLike = {
  readonly ok: boolean;
  readonly status: number;
  readonly json: () => Promise<unknown>;
};

export type HttpFetch = (
  url: string,
  init?: {
    readonly method?: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
    readonly signal?: AbortSignal;
  },
) => Promise<HttpResponseLike>;

export type RetryConfig = ErrorReportingDeps & {
  readonly maxAttempts: number;
  readonly baseDelayMs: number;
};

type Sleep = AbortableDelay;

const defaultSleep: Sleep = delayWithAbort;

const withRetry = async <T>(
  attempt: () => Promise<T>,
  retry: RetryConfig,
  sleep: Sleep,
  n: number,
  label: string,
): Promise<Result<T, AppError>> => {
  try {
    return ok(await attempt());
  } catch (cause) {
    if (n >= retry.maxAttempts) {
      reportSafely(retry.errorReporter, cause, 'bgm-gateway');
      return err(appError('EXTERNAL', `${label}に失敗しました(試行 ${n} 回)`, cause));
    }
    // 指数バックオフ: baseDelayMs * 2^(n-1)。
    await sleep(retry.baseDelayMs * 2 ** (n - 1));
    return withRetry(attempt, retry, sleep, n + 1, label);
  }
};

type GoLibrespotConfig = {
  readonly apiBaseUrl: string;
};

export const createGoLibrespotBgmPlayerGateway = (
  config: GoLibrespotConfig,
  retry: RetryConfig,
): BgmPlayerGateway => {
  const httpFetch = defaultFetch;
  const sleep = defaultSleep;
  // ベース URL の末尾スラッシュを畳んでパス連結の二重スラッシュを防ぐ。
  const base = config.apiBaseUrl.replace(/\/+$/u, '');

  // 2xx 以外は例外化して withRetry の catch へ流す(接続断の throw と同経路で扱う)。
  const postJson = async (path: string, body?: unknown): Promise<void> => {
    const res = await httpFetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) {
      throw new Error(`go-librespot ${path} が status ${res.status} を返しました`);
    }
  };

  // GET /status を取得し zod 検証まで行う(検証失敗も throw して EXTERNAL に畳む)。
  const getStatusRaw = async (signal: AbortSignal | undefined): Promise<GoLibrespotStatus> => {
    signal?.throwIfAborted();
    const res = await httpFetch(`${base}/status`, {
      method: 'GET',
      ...(signal === undefined ? {} : { signal }),
    });
    if (!res.ok) {
      throw new Error(`go-librespot /status が status ${res.status} を返しました`);
    }
    const parsed = goLibrespotStatusSchema.safeParse(await res.json());
    signal?.throwIfAborted();
    if (!parsed.success) {
      throw new Error(
        `go-librespot /status の形式が不正です: ${parsed.error.issues[0]?.message ?? '検証失敗'}`,
      );
    }
    return parsed.data;
  };

  const confirmationError = (name: string): Result<never, AppError> =>
    err(appError('EXTERNAL', `再生は開始しましたが、${name}設定を確認できませんでした`));

  const withStatusDeadline = async <T>(
    operation: (signal: AbortSignal) => Promise<Result<T, AppError>>,
  ): Promise<Result<T, AppError>> => {
    const controller = new AbortController();
    using deadline = {
      signal: controller.signal,
      [Symbol.dispose]: (): void => {
        controller.abort();
      },
    };
    const timedOut = defaultSleep(5000, deadline.signal).then(() => {
      controller.abort();
      return confirmationError('ループ/シャッフル');
    });
    try {
      return await Promise.race([operation(deadline.signal), timedOut]);
    } catch (cause) {
      if (!deadline.signal.aborted) reportSafely(retry.errorReporter, cause, 'bgm-confirmation');
      return confirmationError('ループ/シャッフル');
    }
  };

  const getStatusWithRetry = (signal: AbortSignal): Promise<Result<GoLibrespotStatus, AppError>> =>
    withRetry(() => getStatusRaw(signal), retry, (ms) => sleep(ms, signal), 1, '状態取得');

  // play の応答時には曲一覧がまだ読み込まれていない。
  const waitForContext = async (
    uri: string,
    remaining: number,
    signal: AbortSignal,
  ): Promise<Result<void, AppError>> => {
    signal.throwIfAborted();
    const status = await getStatusWithRetry(signal);
    if (!status.success) return confirmationError('ループ/シャッフル');
    if (status.data.context_uri === uri && status.data.track != null) return ok(undefined);
    if (remaining <= 1) return confirmationError('ループ/シャッフル');
    await sleep(250, signal);
    return waitForContext(uri, remaining - 1, signal);
  };

  const playWithModes = async (
    uri: string,
    body: unknown,
    label: string,
    modes: BgmPlaybackModesDTO,
  ): Promise<Result<void, AppError>> => {
    const played = await withRetry(() => postJson('/player/play', body), retry, sleep, 1, label);
    if (!played.success) return played;
    // ループは曲一覧の読み込み前でも保持されるため、読み込み待ちが時間切れでも無音にならないよう先に送る。
    const repeated = await withRetry(
      () => postJson('/player/repeat_context', { repeat_context: modes.repeat }),
      retry, sleep, 1, '再生は開始しましたが、ループ設定',
    );
    if (!repeated.success) return repeated;
    const loaded = await withStatusDeadline((signal) => waitForContext(uri, 21, signal));
    if (!loaded.success) return loaded;
    const shuffled = await withRetry(
      () => postJson('/player/shuffle_context', { shuffle_context: modes.shuffle }),
      retry, sleep, 1, '再生は開始しましたが、シャッフル設定',
    );
    if (!shuffled.success) return shuffled;
    const status = await withStatusDeadline(getStatusWithRetry);
    if (!status.success) return confirmationError('ループ/シャッフル');
    if (
      status.data.repeat_context !== modes.repeat &&
      status.data.shuffle_context !== modes.shuffle
    ) {
      return confirmationError('ループ/シャッフル');
    }
    if (status.data.repeat_context !== modes.repeat) return confirmationError('ループ');
    if (status.data.shuffle_context !== modes.shuffle) return confirmationError('シャッフル');
    return ok(undefined);
  };

  return {
    play: (uri, modes) => playWithModes(uri, { uri }, '再生開始', modes),
    playFrom: (contextUri, skipToUri, modes) =>
      playWithModes(contextUri, { uri: contextUri, skip_to_uri: skipToUri }, '指定曲の再生開始', modes),
    setRepeat: (enabled) => withRetry(() => postJson('/player/repeat_context', { repeat_context: enabled }), retry, sleep, 1, 'ループ設定'),
    setShuffle: (enabled) => withRetry(() => postJson('/player/shuffle_context', { shuffle_context: enabled }), retry, sleep, 1, 'シャッフル設定'),
    resume: () => withRetry(() => postJson('/player/resume'), retry, sleep, 1, '再生再開'),
    pause: () => withRetry(() => postJson('/player/pause'), retry, sleep, 1, '一時停止'),
    next: () => withRetry(() => postJson('/player/next'), retry, sleep, 1, '次の曲へスキップ'),
    previous: () =>
      withRetry(() => postJson('/player/prev'), retry, sleep, 1, '前の曲へスキップ'),
    setVolume: (volumePercent) =>
      // % 換算に必要な volume_steps は /status からライブ取得する(換算責務を gateway 内に閉じる)。
      withRetry(
        async () => {
          const raw = await getStatusRaw(undefined);
          const max = raw.volume_steps;
          const volume = max > 0 ? Math.round((volumePercent / 100) * max) : 0;
          await postJson('/player/volume', { volume });
        },
        retry,
        sleep,
        1,
        '音量設定',
      ),
    fetchStatus: (): Promise<Result<BgmPlayerStatus, AppError>> =>
      withRetry(async () => translateGoLibrespotStatus(await getStatusRaw(undefined)), retry, sleep, 1, '状態取得'),
  };
};

const defaultFetch: HttpFetch = (url, init) => fetch(url, init);
