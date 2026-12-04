import { z } from 'zod';

import type { AppError } from '@/domain/shared/app-error';
import { parseToResult } from '@/domain/shared/parse-result';
import type { Result } from '@/domain/shared/result';

// 走者ライフサイクル状態。
// notStarted: タイマー未起動 (Run.start 前)。
// running: 計測中。
// paused: 一時停止中。
// finished: 完走確定 (finishTime 保持)。
// forfeit: リタイア確定 (ForfeitResult 保持)。
const runnerStatusSchema = z.enum([
  'notStarted',
  'running',
  'paused',
  'finished',
  'forfeit',
]);

export type RunnerStatus = z.infer<typeof runnerStatusSchema>;

export const createRunnerStatus = (
  value: string,
): Result<RunnerStatus, AppError> => parseToResult(runnerStatusSchema, value);

// 走者が終端状態 (finished または forfeit) かを判定する。
// Run.allRunnersTerminated で集約整合判定に使う。
export const isTerminated = (status: RunnerStatus): boolean =>
  status === 'finished' || status === 'forfeit';
