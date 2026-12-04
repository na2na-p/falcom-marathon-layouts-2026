import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';

// structuredClone は NodeCG の Proxy を複製できない。
export const copyProgressEntrySnapshot = (entry: ProgressEntryDTO): ProgressEntryDTO =>
  entry.runnerResults === undefined
    ? { ...entry }
    : { ...entry, runnerResults: entry.runnerResults.map((result) => ({ ...result })) };
