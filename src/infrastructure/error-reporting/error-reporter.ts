export type ErrorReporter = {
  readonly report: (error: unknown, source: string) => void;
};

export type ErrorReportingDeps = {
  readonly errorReporter: ErrorReporter;
};

export const NOOP_ERROR_REPORTER: ErrorReporter = { report: () => undefined };

export const reportSafely = (
  reporter: ErrorReporter,
  error: unknown,
  source: string,
): void => {
  try {
    reporter.report(error, source);
  } catch {
    // 障害の通知失敗を元の処理へ伝播させない。
  }
};
