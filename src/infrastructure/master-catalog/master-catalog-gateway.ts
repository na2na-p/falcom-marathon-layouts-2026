import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';

// infra(Sheets API)固有の入出力型 / リトライ設定を集約する。
// gateway interface・結果型は domain 層 (@/application/master-catalog-source) が SSOT。

// Sheets から取得したセル行列(行×列の文字列)。infra(Sheets API)固有の型のため domain に置かない。
export type SheetMatrix = readonly (readonly string[])[];

// 1 回の batchGet で取得するマスタtab + performer tab のセル行列対。
// master: gid=0 のゲーム取込行列。performer: 走者/解説名 → SNS 情報の索引元行列(A=名前 / B=X / C=配信先)。
export type MasterSheets = {
  readonly master: SheetMatrix;
  readonly performer: SheetMatrix;
};

// マスタtab + performer tab の取得(IO)責務のみを持つ読取関数。注入して実装をモック可能にする。
export type SheetValuesReader = () => Promise<MasterSheets>;

// マスタtab 読取のリトライ設定。一時的な接続断・レート制限から自己復旧するためのベストエフォート。
// 障害遮断と対称性: LiveSchedulePublisher(write back)と同型のリトライポリシーを持つ。
// 全試行失敗時のみ Result.error(EXTERNAL)を返し、直近 Replicant 状態を維持する責務は呼出側ハンドラ。
export type RetryConfig = ErrorReportingDeps & {
  readonly maxAttempts: number; // 1以上(総試行回数)
  readonly baseDelayMs: number; // 指数バックオフの基準遅延
};
