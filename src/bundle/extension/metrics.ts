import { Registry } from '@prometheus-io/client';

import { timerDisplayRead } from '@/application/run-observation-contract';
import { liveScheduleRead } from '@/application/schedule-read-contract';
import { spotifyLinkRead } from '@/application/spotify-link-read-contract';
import type { WireServerAPILike } from '@/bundle/extension/wire';
import type { ErrorReporter } from '@/infrastructure/error-reporting/error-reporter';
import { createAppMetrics, NOOP_APP_METRICS, type AppMetrics } from '@/infrastructure/metrics/app-metrics';
import { startMetricsServer } from '@/infrastructure/metrics/metrics-server';

export const wireMetricsFromEnv = (
  version: string,
  warn: (message: string) => void,
  nodecg: WireServerAPILike,
  errorReporter: ErrorReporter,
): AppMetrics & Disposable => {
  const disabled = { ...NOOP_APP_METRICS, [Symbol.dispose]: (): void => undefined };
  const rawPort = process.env['METRICS_PORT'];
  if (rawPort === undefined) return disabled;
  const port = Number(rawPort);
  if (rawPort.trim() === '' || !Number.isInteger(port) || port < 0 || port > 65535 || port === 9090) {
    warn(`METRICS_PORT が不正です(${rawPort})。メトリクスを無効化します(0..65535、9090 以外の整数)`);
    return disabled;
  }
  try {
    const registry = new Registry();
    const schedule = nodecg.Replicant(liveScheduleRead.name);
    const timer = nodecg.Replicant(timerDisplayRead.name);
    const spotify = nodecg.Replicant(spotifyLinkRead.name);
    const metrics = createAppMetrics(registry, {
      schedule: () => schedule.value?.entries ?? [],
      timer: () => timer.value?.status ?? 'notStarted',
      spotify: () => spotify.value,
    });
    const server = startMetricsServer({ port, version, warn, registry, resource: metrics, errorReporter });
    return { ...metrics, [Symbol.dispose]: (): void => { server[Symbol.dispose](); } };
  } catch (cause) {
    warn(`アプリメトリクスの起動に失敗しました: ${String(cause)}`);
    return disabled;
  }
};
