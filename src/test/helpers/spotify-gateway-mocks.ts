import { afterEach, vi } from 'vitest';

import type { SpotifyHttpInit } from '@/infrastructure/spotify/spotify-http';
import * as gateway from '@/infrastructure/spotify/spotify-web-api-gateway';

export type SpotifyHttpFetch = (
  url: string, init?: SpotifyHttpInit,
) => Promise<Pick<Response, 'ok' | 'status' | 'json'> & { readonly headers: Pick<Headers, 'get'> }>;

const buildGateway = gateway.createSpotifyWebApiGateway;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

export const createSpotifyWebApiGateway = (
  deps: Parameters<typeof gateway.createSpotifyWebApiGateway>[0] & {
    readonly httpFetch?: SpotifyHttpFetch;
    readonly nowMs?: () => number;
    readonly sleep?: (ms: number) => Promise<void>;
  },
): ReturnType<typeof gateway.createSpotifyWebApiGateway> => {
  if (deps.httpFetch !== undefined) vi.stubGlobal('fetch', deps.httpFetch);
  if (deps.nowMs !== undefined) vi.spyOn(Date, 'now').mockImplementation(deps.nowMs);
  const sleep = deps.sleep;
  if (sleep !== undefined) {
    const schedule = globalThis.setTimeout;
    vi.stubGlobal('setTimeout', (callback: () => void, ms: number): ReturnType<typeof setTimeout> => {
      if (ms >= 5 * 60 * 1000) return schedule(callback, ms);
      void sleep(ms).then(callback);
      return schedule(() => undefined, 0);
    });
  }
  return buildGateway({
    clientId: deps.clientId, tokenStore: deps.tokenStore, notifier: deps.notifier,
    errorReporter: deps.errorReporter, ...(deps.logger === undefined ? {} : { logger: deps.logger }),
  });
};
