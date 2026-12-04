import { z } from 'zod';

import type { SkippedRow } from '@/application/master-catalog-source';
import { defineMessageOperation } from '@/application/message-operation';

export type ImportResult = {
  readonly mode: MasterImportPayload['mode'];
  readonly importedCount: number;
  readonly removedTitles: readonly string[];
  readonly breakdown: {
    readonly added: number;
    readonly updated: number;
    readonly skipped: number;
  };
  readonly scheduleCount: number;
  readonly backupCount: number;
  readonly warnings: readonly SkippedRow[];
};

const masterImportSchema = z
  .object({
    mode: z.enum(['diff', 'replace']),
  })
  .readonly();

export type MasterImportPayload = z.infer<typeof masterImportSchema>;

export const masterImportMessage = defineMessageOperation<ImportResult>()('master:import', masterImportSchema);
