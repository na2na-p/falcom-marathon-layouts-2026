import type { LiveSchedulePublisher } from '@/application/live-schedule-publisher';
import { ok } from '@/domain/shared/result';

export const createUnconfiguredMirrorGateway = (
  warn: (message: string) => void,
): LiveSchedulePublisher => {
  warn('live mirror gateway 未設定(LIVE_SHEETS_SPREADSHEET_ID/credentials を確認)');
  return { mirror: () => Promise.resolve(ok('disabled')) };
};
