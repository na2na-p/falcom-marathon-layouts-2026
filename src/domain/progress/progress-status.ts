import { z } from 'zod';

import type { AppError } from '@/domain/shared/app-error';
import { parseToResult } from '@/domain/shared/parse-result';
import type { Result } from '@/domain/shared/result';

// 進行状態。予定/現在/closing(計測停止後の枠継続)/完了/中止の5値。
// closing: 走者完走で計測停止した後、明示的 advance を待つ「枠継続」状態。graphics は枠を current 同等で
// 維持し、dashboard schedule-panel は closing 行に「次へ進める」ボタンを出す(rtainjapan 型 UX)。
const progressStatusSchema = z.enum([
  'scheduled',
  'current',
  'closing',
  'finished',
  'cancelled',
]);

export type ProgressStatus = z.infer<typeof progressStatusSchema>;

// 区分文字列を検証して構築する(列挙外は VALIDATION)。
export const createProgressStatus = (
  value: string,
): Result<ProgressStatus, AppError> =>
  parseToResult(progressStatusSchema, value);

// 許可遷移マップ。予定->完了の直行は不可とし、完了には必ず現在(または closing)を経由させる運用制約を表現する。
// closing は current の延長として扱い、advance で finished、revert で current へ戻す。
const allowedTransitions = {
  scheduled: ['current', 'cancelled'],
  current: ['closing', 'finished', 'cancelled', 'scheduled'],
  closing: ['finished', 'current', 'cancelled'],
  finished: ['current'],
  cancelled: ['scheduled'],
} as const satisfies Record<ProgressStatus, readonly ProgressStatus[]>;

// 現在状態から次状態への遷移可否を遷移マップに基づき純関数で判定する。
export const canTransitionTo = (
  current: ProgressStatus,
  next: ProgressStatus,
): boolean => allowedTransitions[current].some((allowed) => allowed === next);

// 進行が「配信枠を占有している active 状態」(current または枠継続の closing)かを判定する。
// closing は走者完走で計測停止した直後の枠継続状態で、graphics / extension / dashboard の各層は
// current と等価に「今の枠」として扱う。current || closing の二値判定をこの述語へ集約する。
export const isCurrentOrClosing = (status: ProgressStatus): boolean =>
  status === 'current' || status === 'closing';
