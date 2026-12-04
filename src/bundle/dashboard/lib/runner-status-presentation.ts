import type { BadgeProps } from '@/bundle/dashboard/components/Badge';

export const runnerTimingStatusLabel = (status: string | null | undefined): string => {
  if (status === 'running') return '計測中';
  if (status === 'paused') return '一時停止';
  if (status === 'finished') return '完走';
  if (status === 'forfeit') return 'リタイア';
  if (status === 'notStarted') return '未開始';
  return '不明';
};

export const runnerTimingStatusTone = (
  status: string | null | undefined,
): BadgeProps['tone'] => {
  if (status === 'running') return 'success';
  if (status === 'paused') return 'warning';
  if (status === 'finished') return 'destructive';
  if (status === 'forfeit') return 'destructive';
  return 'neutral';
};
