import type {
  ImportMasterAndReconcileScheduleUseCase,
} from '@/application/import-master-and-reconcile-schedule-use-case';
import type { ImportResult } from '@/application/master-catalog-import-contract';
import { masterImportMessage } from '@/application/master-catalog-import-contract';
import type { RecalculateScheduledStartTimeUseCase } from '@/application/recalculate-scheduled-start-time-use-case';
import { triggerRecalculate } from '@/bundle/extension/recalculate-schedule-after-mutation';
import type { AckLike } from '@/bundle/extension/respond';
import { catchInternal, respondAck } from '@/bundle/extension/respond';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { isolateAppMetrics, type AppMetrics } from '@/infrastructure/metrics/app-metrics';

type MasterImportHandlerDeps = ErrorReportingDeps & {
  readonly metrics: AppMetrics;
  readonly importMasterCatalogUseCase: Pick<ImportMasterAndReconcileScheduleUseCase, 'execute'>;
  readonly recalculateScheduledStartTimeUseCase: Pick<RecalculateScheduledStartTimeUseCase, 'execute'>;
  readonly now: () => string;
};

export const createMasterImportHandler =
  (deps: MasterImportHandlerDeps) => {
    const metrics = isolateAppMetrics(deps.metrics);
    return async (payload: unknown, ack?: AckLike): Promise<void> => {
      const result = await catchInternal(
        () => execute(deps, payload),
        masterImportMessage.name,
        deps.errorReporter,
      );
      metrics.recordMasterImport(result.success ? 'ok' : 'error');
      respondAck(ack, result);
    };
  };

const execute = async (
  deps: MasterImportHandlerDeps,
  payload: unknown,
): Promise<Result<ImportResult, AppError>> => {
  const parsed = masterImportMessage.parse(payload);
  if (isErr(parsed)) return parsed;

  const useCaseResult = await deps.importMasterCatalogUseCase.execute(parsed.data.mode);
  if (isErr(useCaseResult)) return useCaseResult;

  // 再計算に失敗しても取込成功の応答は変更しない。
  await triggerRecalculate(deps.recalculateScheduledStartTimeUseCase, deps.now());

  return ok({
    mode: parsed.data.mode,
    importedCount: useCaseResult.data.importedCount,
    removedTitles: useCaseResult.data.removedTitles,
    breakdown: useCaseResult.data.breakdown,
    scheduleCount: useCaseResult.data.scheduleCount,
    backupCount: useCaseResult.data.backupCount,
    warnings: useCaseResult.data.warnings,
  });
};
