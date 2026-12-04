import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';

// infra(Sheets API)固有の入出力型 / リトライ設定を集約する。
// gateway interface・射影 DTO は domain 層 (@/application/live-schedule-publisher) が SSOT。

// ライブtab へ書き込むセル行列(行×列の文字列)。infra(Sheets API)固有の型のため domain に置かない。
export type SheetMatrix = readonly (readonly string[])[];

// セル行列の書込(IO)責務のみを持つ writer。注入して実装をモック可能にする。
export type SheetWriter = (rows: SheetMatrix) => Promise<void>;

// 片方向 write-back のリトライ設定(ベストエフォート)。infra 実装(google-sheets) 固有のポリシーのため
// domain に置かない(同じ gateway interface でも実装毎に異なる)。
export type RetryConfig = ErrorReportingDeps & {
  readonly maxAttempts: number; // 1以上(総試行回数)
  readonly baseDelayMs: number; // 指数バックオフの基準遅延
};
