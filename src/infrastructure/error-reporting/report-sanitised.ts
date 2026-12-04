import type { ErrorReporter } from '@/infrastructure/error-reporting/error-reporter';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';

type Operation =
  | 'master-catalog-gateway'
  | 'live-mirror-gateway'
  | 'mirroring-live-schedule-repository'
  | 'spotify-token-load'
  | 'spotify-token-save'
  | 'spotify-token-clear'
  | 'TypeError'
  | 'Error';

const httpStatus = (cause: unknown): number | undefined => {
  if (typeof cause !== 'object' || cause === null) return undefined;
  const response = 'response' in cause ? cause.response : undefined;
  const status = 'status' in cause ? cause.status
    : typeof response === 'object' && response !== null && 'status' in response ? response.status : undefined;
  return typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599
    ? status : undefined;
};

export const reportSanitised = (
  reporter: ErrorReporter,
  cause: unknown,
  operation: Operation,
  source: Operation | 'spotify-http' = operation,
): void => {
  try {
    const status = httpStatus(cause);
    const code = typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined;
    const safeCode = typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,40}$/.test(code) ? code : undefined;
    const message = `${operation}${status === undefined ? '' : ` status ${status}`}`
      + (safeCode === undefined ? '' : `: ${safeCode}`);
    reportSafely(reporter, new Error(message), source);
  } catch {
    // ライブラリ例外のプロパティ参照や通知の失敗を呼出元へ戻さない。
  }
};
