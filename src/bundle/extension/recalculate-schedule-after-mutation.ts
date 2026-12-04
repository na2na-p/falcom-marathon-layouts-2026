import type { RecalculateScheduledStartTimeUseCase } from '@/application/recalculate-scheduled-start-time-use-case';
import { isOk } from '@/domain/shared/result';

export const triggerRecalculate = async (
  useCase: Pick<RecalculateScheduledStartTimeUseCase, 'execute'>,
  now: string,
): Promise<boolean> => {
  const result = await useCase.execute({ now });
  return isOk(result);
};

