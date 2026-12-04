import type { z } from 'zod';

import type { HttpFetch } from '@/infrastructure/bgm/go-librespot-bgm-player-gateway';
import { goLibrespotContextStatusSchema } from '@/infrastructure/bgm/go-librespot-status-response-contract';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';

const statusSchema = goLibrespotContextStatusSchema.readonly();

type PlayerStatus = z.infer<typeof statusSchema>;
type PlayerStatusSamplerDeps = {
  readonly apiBaseUrl: string;
  readonly fetch: HttpFetch;
  readonly setInterval: (callback: () => void, ms: number) => ReturnType<typeof setInterval>;
  readonly clearInterval: (handle: ReturnType<typeof setInterval>) => void;
  readonly setTimeout: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimeout: (handle: ReturnType<typeof setTimeout>) => void;
  readonly onSuccess: () => void;
  readonly onFailure: () => void;
};
export type PlayerStatusSampler = Disposable & {
  readonly read: () => PlayerStatus | undefined;
};

export const createPlayerStatusSampler = (deps: PlayerStatusSamplerDeps): PlayerStatusSampler => {
  const latest: MutableRef<PlayerStatus | undefined> = { current: undefined };
  const stopped: MutableRef<boolean> = { current: false };
  const active: MutableRef<Disposable | undefined> = { current: undefined };
  const isStopped = (): boolean => stopped.current;
  const sample = async (): Promise<void> => {
    if (stopped.current || active.current !== undefined) return;
    const controller = new AbortController();
    const deadline = Promise.withResolvers<never>();
    const onAbort = (): void => { deadline.reject(new Error('status request aborted')); };
    controller.signal.addEventListener('abort', onAbort, { once: true });
    const timeout = deps.setTimeout(() => { controller.abort(); }, 2_000);
    using request = {
      [Symbol.dispose](): void {
        controller.abort();
        deps.clearTimeout(timeout);
        controller.signal.removeEventListener('abort', onAbort);
      },
    };
    // eslint-disable-next-line functional/immutable-data -- 通信資源を停止処理へ引き渡す
    active.current = request;
    try {
      const status = await Promise.race([
        (async (): Promise<PlayerStatus> => {
          const response = await deps.fetch(`${deps.apiBaseUrl.replace(/\/+$/u, '')}/status`, {
            method: 'GET', signal: controller.signal,
          });
          if (!response.ok) throw new Error(`status: ${response.status}`);
          return statusSchema.parse(await response.json());
        })(),
        deadline.promise,
      ]);
      if (isStopped()) return;
      // eslint-disable-next-line functional/immutable-data -- 定期取得の直近成功値を公開する
      latest.current = status;
      deps.onSuccess();
    } catch {
      if (!isStopped()) deps.onFailure();
    } finally {
      // eslint-disable-next-line functional/immutable-data -- 通信終了後は次の取得を許可する
      active.current = undefined;
    }
  };
  const interval = deps.setInterval(() => { void sample(); }, 15_000);
  return {
    read: () => latest.current,
    [Symbol.dispose](): void {
      // eslint-disable-next-line functional/immutable-data -- 停止後の通信結果を無視する
      stopped.current = true;
      deps.clearInterval(interval);
      active.current?.[Symbol.dispose]();
    },
  };
};
