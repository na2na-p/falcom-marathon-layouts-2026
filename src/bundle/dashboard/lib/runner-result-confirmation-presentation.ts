import type { BadgeProps } from '@/bundle/dashboard/components/Badge';

export const runnerConfirmationTone = (params: {
  readonly confirmed: boolean | undefined;
  readonly present: boolean;
}): BadgeProps['tone'] => {
  if (!params.present) return 'neutral';
  if (params.confirmed === true) return 'success';
  return 'warning';
};
