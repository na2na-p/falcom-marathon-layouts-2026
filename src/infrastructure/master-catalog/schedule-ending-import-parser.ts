import type { MasterCatalogResult } from '@/application/master-catalog-source';
import type { Result } from '@/domain/shared/result';
import { err } from '@/domain/shared/result';
import { parseDurationToSeconds } from '@/infrastructure/master-catalog/sheet-duration-parser';
import { parseScheduledTime } from '@/infrastructure/master-catalog/sheet-scheduled-time-parser';

type EndingColumns = {
  readonly title: number;
  readonly runner: number;
  readonly category: number;
  readonly est: number;
  readonly prep: number;
  readonly scheduledTime: number;
};

type ScheduleEndingImport = {
  readonly rowNumber: number | undefined;
  readonly scheduleEnding: MasterCatalogResult['scheduleEnding'];
  readonly skipped: MasterCatalogResult['skipped'];
};

const cellAt = (row: readonly string[], index: number): string =>
  index < 0 ? '' : (row[index] ?? '').trim();

const parseEndingDuration = (raw: string): Result<number, string> => {
  const duration = parseDurationToSeconds(raw);
  return duration.success && duration.data < 0 ? err('時間は 0 以上である必要があります') : duration;
};

export const parseScheduleEndingImport = (
  rows: readonly (readonly string[])[],
  headerRowIndex: number,
  columns: EndingColumns,
): ScheduleEndingImport => {
  const lastRow = rows.slice(headerRowIndex + 1).flatMap((row, offset) => {
    const title = cellAt(row, columns.title);
    return title === '' ? [] : [{ row, rowNumber: headerRowIndex + offset + 2, title }];
  }).at(-1);
  const endingRow = lastRow !== undefined && lastRow.title !== 'オープニング' &&
    cellAt(lastRow.row, columns.runner) === '' && cellAt(lastRow.row, columns.category) === ''
    ? lastRow : undefined;
  if (endingRow === undefined) return { rowNumber: undefined, scheduleEnding: null, skipped: [] };
  const estimate = parseEndingDuration(cellAt(endingRow.row, columns.est));
  const prep = parseEndingDuration(cellAt(endingRow.row, columns.prep));
  if (!estimate.success || !prep.success) {
    const reason = !estimate.success
      ? `予定時間の解析に失敗: ${estimate.error}`
      : !prep.success ? `準備時間の解析に失敗: ${prep.error}` : '';
    return {
      rowNumber: endingRow.rowNumber, scheduleEnding: null,
      skipped: [{ rowNumber: endingRow.rowNumber, title: endingRow.title, reason }],
    };
  }
  return {
    rowNumber: endingRow.rowNumber, skipped: [],
    scheduleEnding: {
      title: endingRow.title, estimateSeconds: estimate.data, prepTimeSeconds: prep.data,
      scheduledTime: parseScheduledTime(cellAt(endingRow.row, columns.scheduledTime)),
    },
  };
};
