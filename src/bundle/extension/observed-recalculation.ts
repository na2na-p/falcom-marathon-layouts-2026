import type { RecalculateScheduledStartTimeUseCase } from '@/application/recalculate-scheduled-start-time-use-case';
import { isolateAppMetrics, type AppMetrics } from '@/infrastructure/metrics/app-metrics';

export const observeRecalculation = (
  useCase: Pick<RecalculateScheduledStartTimeUseCase, 'execute'>,
  recorder: AppMetrics,
): Pick<RecalculateScheduledStartTimeUseCase, 'execute'> => {
  const metrics = isolateAppMetrics(recorder);
  return {
    execute: async (input): ReturnType<RecalculateScheduledStartTimeUseCase['execute']> => {
      try {
        const result = await useCase.execute(input);
        metrics.recordRecalculate(result.success ? 'ok' : 'error', result.success ? result.data.warnings.length : 0);
        return result;
      } catch (cause) {
        metrics.recordRecalculate('error', 0);
        throw cause;
      }
    },
  };
};
