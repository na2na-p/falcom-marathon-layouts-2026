import { useEffect, useState } from 'react';

const DEFAULT_TICK_MS = 1000;

type UseNowDeps = {
  readonly now: () => Date;
};

// setInterval は秒境界からずれるため、次の秒境界までの残時間を毎回計算する。
const defaultScheduler = (callback: () => void): (() => void) => {
  const controller = new AbortController();
  const { signal } = controller;

  const schedule = (delay: number): void => {
    globalThis.setTimeout(() => {
      if (signal.aborted) return;
      callback();
      schedule(DEFAULT_TICK_MS - (Date.now() % DEFAULT_TICK_MS));
    }, delay);
  };

  schedule(DEFAULT_TICK_MS - (Date.now() % DEFAULT_TICK_MS));
  return (): void => {
    controller.abort();
  };
};

export const useNow = (deps: UseNowDeps): Date => {
  const [value, setValue] = useState<Date>(() => deps.now());

  useEffect(() => defaultScheduler(() => {
    setValue(deps.now());
  }), [deps]);

  return value;
};
