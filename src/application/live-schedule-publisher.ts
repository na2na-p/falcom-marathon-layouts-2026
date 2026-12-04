import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

// ライブtab へ書き戻す1行分の射影(write 契約)。視聴者の関心(いつ・何を・どのカテゴリ/形式で・誰が・どの機種で)
// に沿った列を持つ。LiveSchedule / Run / GameCatalog からの射影は呼び出し側(extension 層)の責務とし、
// 本 gateway は確定済みの射影行のみを受け取る(関心の分離: 射影=use case/post-trigger 層 / 書出し=本 gateway)。
// 進行状態(state)は出力対象外: Sheets へは公開せず内部 ProgressEntry.status に閉じる。
// 開始時刻(startTime)は status により描き分ける(scheduled→開始予定/current→実開始(Run anchor)/finished→
// 実開始(ProgressEntry に吸収済))。生成側で 1 列に統合済みのため、本層では描き分けの責務を持たない。
// gameTitle / category / platform / runnerNames は GameCatalog 経由で解決した表示情報(GameId は内部 binding
// 専用で本 entry には載せない)。値は内部表現を統一する(時刻は ISO 8601 / 未解決は空文字・空配列)。
// 形式(単走/並走)と走者列の「、」連結は表示ラベルであり Sheets 書出し層が runnerNames から整形する。
export type LiveSchedulePublicationEntry = {
  readonly startTime: string; // 開始時刻(status により scheduled/actual を切替・未確定は空文字)
  readonly gameTitle: string; // タイトル(catalog 不在は空文字で「未解決」を表現)
  readonly category: string; // カテゴリ(catalog 不在 / 未設定は空文字で「未解決」を表現)
  readonly runnerNames: readonly string[]; // 走者(role=runner)の表示名(順序保持)。形式判定と「、」連結の材料・未解決は空配列
  readonly platform: string; // 機種(catalog 不在 / 未設定は空文字で「未解決」を表現)
  readonly estimateSeconds: number; // 予定時間(秒・正値・catalog 不在は 0 で「未解決」を表現)
};

type LiveSchedulePublicationOutcome = 'written' | 'unchanged' | 'disabled';

// ライブ状態(進行)を Google Sheets のライブtab へ片方向・ベストエフォートで書き出すミラーゲートウェイ。
// 読み戻さない(Aggregate 永続往復でない)ため Repository と区別する。書出し失敗は Result.err を返すのみで
// Replicant(SSOT)と表示には影響を与えない(代替フロー・影響遮断)。復旧後に再書き出しする。
export type LiveSchedulePublisher = {
  readonly mirror: (
    entries: readonly LiveSchedulePublicationEntry[],
  ) => Promise<Result<LiveSchedulePublicationOutcome, AppError>>;
};
