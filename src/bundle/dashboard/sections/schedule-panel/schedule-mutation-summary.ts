import type { ScheduleMutationResult } from '@/application/schedule-operation-contract';

export const describeScheduleMutationResult = (data: ScheduleMutationResult): string =>
  `予定時刻の再計算: ${data.recalculated ? '行いました' : '変更はありません'} / 配信表示への同期: ${
    data.mirrored ? '行いました' : '設定されていません'}`;
