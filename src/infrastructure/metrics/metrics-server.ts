import { createServer } from 'node:http';

import { Gauge, type Registry } from '@prometheus-io/client';

import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import { registerProcessMetrics } from '@/infrastructure/metrics/process-metrics';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';

type MetricsServerOptions = ErrorReportingDeps & {
  readonly port: number;
  readonly version: string;
  readonly registry: Registry;
  readonly resource: Disposable | undefined;
  readonly warn: (message: string) => void;
};

export const startMetricsServer = ({
  port, version, warn, registry, resource, errorReporter,
}: MetricsServerOptions): Disposable => {
  const stopped: MutableRef<boolean> = { current: false };
  const processMetrics: MutableRef<Disposable | undefined> = { current: undefined };
  const logFailure = (cause: unknown): void => {
    reportSafely(errorReporter, cause, 'metrics-server');
    warn(`メトリクスの処理に失敗しました: ${cause instanceof Error ? cause.message : String(cause)}`);
  };
  const server = createServer((request, response) => {
    if (request.url !== '/metrics') {
      response.writeHead(404).end();
      return;
    }
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' }).end();
      return;
    }
    void registry.metrics().then((metrics) => {
      if (stopped.current || response.destroyed) return;
      response.writeHead(200, { 'Content-Type': registry.contentType }).end(metrics);
    }).catch((cause: unknown) => {
      logFailure(cause);
      if (!response.destroyed) response.writeHead(500).end();
    });
  });
  const stop = (): void => {
    if (stopped.current) return;
    // eslint-disable-next-line functional/immutable-data -- lifecycle の停止状態を内部セルに限定する
    stopped.current = true;
    server.close();
    server.closeAllConnections();
    processMetrics.current?.[Symbol.dispose]();
    resource?.[Symbol.dispose]();
    registry.clear();
  };
  server.on('error', (cause) => {
    logFailure(cause);
    stop();
  });
  try {
    // eslint-disable-next-line functional/immutable-data -- 監視リソースをサーバの停止処理に所有させる
    processMetrics.current = registerProcessMetrics(registry);
    new Gauge({
      name: 'falcom_marathon_extension_info',
      help: 'Extension version information.',
      labelNames: ['version'],
      registers: [registry],
    }).set({ version }, 1);
    server.listen(port, '0.0.0.0');
  } catch (cause) {
    logFailure(cause);
    stop();
  }
  return { [Symbol.dispose]: stop };
};
