import { monitorEventLoopDelay } from 'node:perf_hooks';

import { Counter, Gauge, type Registry } from '@prometheus-io/client';

export const registerProcessMetrics = (registry: Registry): Disposable => {
  const userCpu = new Counter({
    name: 'process_cpu_user_seconds_total',
    help: 'Total user CPU time spent in seconds.',
    registers: [registry],
    collect(): void {
      const cpu = process.cpuUsage();
      // Counter に set API がないため、プロセスの累積値で置き換える。
      userCpu.reset();
      systemCpu.reset();
      totalCpu.reset();
      userCpu.inc(cpu.user / 1e6);
      systemCpu.inc(cpu.system / 1e6);
      totalCpu.inc((cpu.user + cpu.system) / 1e6);
    },
  });
  const systemCpu = new Counter({
    name: 'process_cpu_system_seconds_total',
    help: 'Total system CPU time spent in seconds.',
    registers: [registry],
  });
  const totalCpu = new Counter({
    name: 'process_cpu_seconds_total',
    help: 'Total user and system CPU time spent in seconds.',
    registers: [registry],
  });
  const startTime = Date.now() / 1000 - process.uptime();
  const gauges = [
    ['process_start_time_seconds', 'Start time since unix epoch in seconds.', (): number => startTime],
    ['process_resident_memory_bytes', 'Resident memory size in bytes.', (): number => process.memoryUsage.rss()],
    ['nodejs_heap_size_total_bytes', 'Process heap size in bytes.', (): number => process.memoryUsage().heapTotal],
    ['nodejs_heap_size_used_bytes', 'Process heap size used in bytes.', (): number => process.memoryUsage().heapUsed],
    ['nodejs_external_memory_bytes', 'External memory size in bytes.', (): number => process.memoryUsage().external],
  ] as const;
  gauges.forEach(([name, help, read]) => {
    new Gauge({
      name,
      help,
      registers: [registry],
      collect(): void { this.set(read()); },
    });
  });
  new Gauge({
    name: 'nodejs_eventloop_lag_mean_seconds',
    help: 'Mean event loop delay in seconds.',
    registers: [registry],
    collect(): void {
      this.set(Number.isFinite(histogram.mean) ? histogram.mean / 1e9 : 0);
      lagP99.set(histogram.percentile(99) / 1e9);
      lagMax.set(histogram.max / 1e9);
      histogram.reset();
    },
  });
  const lagP99 = new Gauge({
    name: 'nodejs_eventloop_lag_p99_seconds',
    help: '99th percentile event loop delay in seconds.',
    registers: [registry],
  });
  const lagMax = new Gauge({
    name: 'nodejs_eventloop_lag_max_seconds',
    help: 'Maximum event loop delay in seconds.',
    registers: [registry],
  });
  const histogram = monitorEventLoopDelay({ resolution: 20 });
  histogram.enable();
  return { [Symbol.dispose]: (): void => { histogram.disable(); } };
};
