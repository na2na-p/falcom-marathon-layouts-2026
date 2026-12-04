import type { BadgeProps } from '@/bundle/dashboard/components/Badge';

export const scheduleEntryStatusLabel = (status: string): string => {
  if (status === 'current') return '進行中';
  if (status === 'closing') return '計測終了・切替待ち';
  if (status === 'scheduled') return '予定';
  if (status === 'finished') return '完了';
  if (status === 'cancelled') return '中止';
  return status;
};

export const scheduleEntryStatusTone = (status: string): BadgeProps['tone'] => {
  if (status === 'current') return 'info';
  if (status === 'closing') return 'info';
  if (status === 'finished') return 'success';
  if (status === 'cancelled') return 'destructive';
  return 'neutral';
};
