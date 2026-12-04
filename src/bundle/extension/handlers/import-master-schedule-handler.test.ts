import { describe, expect, it, vi } from 'vitest';

import type {
  ImportMasterAndReconcileScheduleUseCase,
} from '@/application/import-master-and-reconcile-schedule-use-case';
import type { MasterImportPayload, ImportResult } from '@/application/master-catalog-import-contract';
import type {
  RecalculateScheduledStartTimeUseCase,
} from '@/application/recalculate-scheduled-start-time-use-case';
import { createMasterImportHandler } from '@/bundle/extension/handlers/import-master-schedule-handler';
import {
  createAckMock,
  lastAckErr,
  lastAckResponse,
} from '@/bundle/extension/test-helpers';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { NOOP_APP_METRICS } from '@/infrastructure/metrics/app-metrics';

type ImportMode =
  MasterImportPayload['mode'];

type UseCaseImportResult =
  Omit<ImportResult, 'mode'>;

type RecalculateScheduledStartTimeResult =
  Extract<Awaited<ReturnType<RecalculateScheduledStartTimeUseCase['execute']>>, { readonly success: true }>['data'];

// import の execute は async のため Promise を返す mock 関数を作る最小ヘルパ。
type ImportMock = ReturnType<
  typeof vi.fn<
    (mode: ImportMode) => Promise<
      Result<UseCaseImportResult, AppError>
    >
  >
>;
const mockImportUseCase = (
  executeImpl: ImportMock,
): Pick<ImportMasterAndReconcileScheduleUseCase, 'execute'> => {
  return { execute: executeImpl };
};

const mockRecalculateUseCase = (
  result: Result<RecalculateScheduledStartTimeResult, AppError> = ok({ warnings: [] }),
): Pick<RecalculateScheduledStartTimeUseCase, 'execute'> => {
  return {
    execute: vi.fn(() => Promise.resolve(result)),
  };
};

const NOW_ISO = '2026-06-21T13:00:00.000Z';

describe('createMasterImportHandler', () => {
  describe('正常系', () => {
    it('mode=diff の取込結果を ack=Result.ok の ImportResult として返す', async () => {
      const skippedWarning = {
        rowNumber: 14,
        title: 'Broken Game',
        reason: 'EST が空',
      };
      const importMock: ImportMock = vi.fn(() =>
        Promise.resolve(
          ok({
            importedCount: 3,
            breakdown: { added: 1, updated: 1, skipped: 1 },
            scheduleCount: 2,
            backupCount: 1,
            warnings: [skippedWarning],
            scheduledTimings: [],
            backupGameIds: [], scheduleEnding: null,
            importedGameIds: [], removedTitles: [],
          }),
        ),
      );
      const handler = createMasterImportHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        importMasterCatalogUseCase: mockImportUseCase(importMock),
        recalculateScheduledStartTimeUseCase: mockRecalculateUseCase(),

        now: () => NOW_ISO,
      });
      const { ack, spy } = createAckMock();

      await handler({ mode: 'diff' }, ack);

      expect(importMock).toHaveBeenCalledWith('diff');
      expect(spy).toHaveBeenCalledTimes(1);
      expect(lastAckErr(spy)).toBeNull();
      expect(lastAckResponse(spy)).toEqual(ok({
        mode: 'diff',
        removedTitles: [],
        importedCount: 3,
        breakdown: { added: 1, updated: 1, skipped: 1 },
        scheduleCount: 2,
        backupCount: 1,
        warnings: [skippedWarning],
      }));
    });

    it('成功時に再計算 UseCase を deps.now で呼ぶ(連鎖)', async () => {
      const importMock: ImportMock = vi.fn(() =>
        Promise.resolve(
          ok({
            importedCount: 0,
            breakdown: { added: 0, updated: 0, skipped: 0 },
            scheduleCount: 0,
            backupCount: 0,
            warnings: [],
            scheduledTimings: [],
            backupGameIds: [], scheduleEnding: null,
            importedGameIds: [], removedTitles: [],
          }),
        ),
      );
      const recalcExecute = vi.fn(() =>
        Promise.resolve(ok({ warnings: [] })),
      );
      const recalculateUseCase = {
        execute: recalcExecute,
      };
      const handler = createMasterImportHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        importMasterCatalogUseCase: mockImportUseCase(importMock),
        recalculateScheduledStartTimeUseCase: recalculateUseCase,

        now: () => NOW_ISO,
      });
      const { ack } = createAckMock();

      await handler({ mode: 'replace' }, ack);

      expect(recalcExecute).toHaveBeenCalledWith({ now: NOW_ISO });
    });
  });

  describe('payload バリデーション', () => {
    it('mode が不正な enum なら VALIDATION で ack 返却し UseCase は呼ばない', async () => {
      const importMock: ImportMock = vi.fn();
      const handler = createMasterImportHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        importMasterCatalogUseCase: mockImportUseCase(importMock),
        recalculateScheduledStartTimeUseCase: mockRecalculateUseCase(),

        now: () => NOW_ISO,
      });
      const { ack, spy } = createAckMock();

      await handler({ mode: 'invalid' }, ack);

      expect(importMock).not.toHaveBeenCalled();
      expect(lastAckResponse(spy)).toMatchObject({ success: false, error: { code: 'VALIDATION' } });
    });

    it('payload が空オブジェクトでも VALIDATION で弾く', async () => {
      const importMock: ImportMock = vi.fn();
      const handler = createMasterImportHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        importMasterCatalogUseCase: mockImportUseCase(importMock),
        recalculateScheduledStartTimeUseCase: mockRecalculateUseCase(),

        now: () => NOW_ISO,
      });
      const { ack, spy } = createAckMock();
      await handler({}, ack);
      expect(importMock).not.toHaveBeenCalled();
      expect(lastAckResponse(spy)).toMatchObject({ success: false });
    });
  });

  describe('UseCase 失敗系', () => {
    it('UseCase.error をそのまま ack で伝播する(再計算はトリガーしない)', async () => {
      const importMock: ImportMock = vi.fn(() =>
        Promise.resolve(err(appError('EXTERNAL', 'Sheets 断')))
      );
      const recalcExecute = vi.fn(() =>
        Promise.resolve(ok({ warnings: [] })),
      );
      const recalculateUseCase = {
        execute: recalcExecute,
      };
      const handler = createMasterImportHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        importMasterCatalogUseCase: mockImportUseCase(importMock),
        recalculateScheduledStartTimeUseCase: recalculateUseCase,

        now: () => NOW_ISO,
      });
      const { ack, spy } = createAckMock();
      await handler({ mode: 'diff' }, ack);
      expect(recalcExecute).not.toHaveBeenCalled();
      expect(lastAckResponse(spy)).toMatchObject({ success: false, error: { code: 'EXTERNAL' } });
    });
  });

  describe('例外保護', () => {
    it('UseCase が例外を投げても INTERNAL で ack を返す(ハンドラは throw しない)', async () => {
      const importMock: ImportMock = vi.fn(() => {
        throw new Error('boom');
      });
      const handler = createMasterImportHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        importMasterCatalogUseCase: mockImportUseCase(importMock),
        recalculateScheduledStartTimeUseCase: mockRecalculateUseCase(),

        now: () => NOW_ISO,
      });
      const { ack, spy } = createAckMock();
      await expect(handler({ mode: 'diff' }, ack)).resolves.toBeUndefined();
      expect(lastAckResponse(spy)).toMatchObject({ success: false, error: { code: 'INTERNAL' } });
    });
  });

});
