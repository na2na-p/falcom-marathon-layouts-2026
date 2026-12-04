// Spotify への HTTP 1 往復を担う最小クライアント。責務は「通信」だけで、
// ステータスの業務的解釈(未接続か・恒久失敗か)は呼出側に委ねる。
//
// 429 のみここで扱う: Retry-After 秒だけ待って 1 回だけ再送する(レート制限は通信層の関心であり、
// 呼び出し元の全経路に同じ待ち処理を書かせないため)。通信そのものの失敗だけを EXTERNAL に畳む。

import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { reportSanitised } from '@/infrastructure/error-reporting/report-sanitised';

// HTTP レスポンスの構造的最小契約(fetch の Response は本契約を満たす)。
type SpotifyHttpResponseLike = {
  readonly ok: boolean;
  readonly status: number;
  readonly json: () => Promise<unknown>;
  readonly headers: { readonly get: (name: string) => string | null };
};

export type SpotifyHttpInit = {
  readonly method: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
};

type SpotifyHttpFetch = (
  url: string,
  init?: SpotifyHttpInit,
) => Promise<SpotifyHttpResponseLike>;

// 1 往復の結果。非 2xx も「通信は成功」として返し、解釈は呼出側が行う。
export type SpotifyHttpAttempt = {
  readonly ok: boolean;
  readonly status: number;
  readonly body: unknown;
};

export type SpotifyHttpClient = {
  readonly send: (
    url: string,
    init: SpotifyHttpInit,
    label: string,
  ) => Promise<Result<SpotifyHttpAttempt, AppError>>;
};

type SpotifyHttpClientDeps = ErrorReportingDeps;

// Retry-After が無い / 解釈できない 429 の待機秒(過度な待ちを避ける最小値)。
const DEFAULT_RETRY_AFTER_SECONDS = 1;

const defaultFetch: SpotifyHttpFetch = (url, init) => fetch(url, init);

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

// json() は空 body / 非 JSON で throw するため、失敗を undefined に畳んで呼出側の検証に委ねる。
const readJson = async (res: SpotifyHttpResponseLike): Promise<unknown> => {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
};

const parseRetryAfterSeconds = (raw: string | null): number | undefined => {
  if (raw === null) return undefined;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
};

const safeFetchCause = (cause: unknown): string => {
  const name = cause instanceof TypeError ? 'TypeError' : 'Error';
  const nested = cause instanceof Error ? cause.cause : undefined;
  const code = typeof nested === 'object' && nested !== null && 'code' in nested
    ? nested.code
    : undefined;
  const knownCodes = ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'];
  return typeof code === 'string' && knownCodes.some((known) => known === code)
    ? `${name}: ${code}`
    : name;
};

export const createSpotifyHttpClient = (
  deps: SpotifyHttpClientDeps,
): SpotifyHttpClient => {
  const httpFetch = defaultFetch;
  const sleep = defaultSleep;

  const attempt = async (
    url: string,
    init: SpotifyHttpInit,
    label: string,
  ): Promise<
    Result<
      SpotifyHttpAttempt & { readonly retryAfterSeconds: number | undefined },
      AppError
    >
  > => {
    try {
      const res = await httpFetch(url, init);
      return ok({
        ok: res.ok,
        status: res.status,
        body: await readJson(res),
        retryAfterSeconds: parseRetryAfterSeconds(res.headers.get('retry-after')),
      });
    } catch (cause) {
      reportSanitised(
        deps.errorReporter, { code: safeFetchCause(cause).split(': ')[1] },
        cause instanceof TypeError ? 'TypeError' : 'Error', 'spotify-http',
      );
      // 要求内容(トークンを含むヘッダ・ボディ)はメッセージに載せない。
      return err(
        appError('EXTERNAL', `${label}に失敗しました(Spotify へ接続できません)`, safeFetchCause(cause)),
      );
    }
  };

  return {
    send: async (
      url,
      init,
      label,
    ): Promise<Result<SpotifyHttpAttempt, AppError>> => {
      const first = await attempt(url, init, label);
      if (isErr(first)) return first;
      if (first.data.status !== 429) return first;
      await sleep(
        (first.data.retryAfterSeconds ?? DEFAULT_RETRY_AFTER_SECONDS) * 1000,
      );
      return attempt(url, init, label);
    },
  };
};
