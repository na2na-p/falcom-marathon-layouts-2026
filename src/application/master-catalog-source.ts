import type { Game } from '@/domain/game/game';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

// 行レベルの通知(rowNumber/title/reason)。取込不可でスキップした行と、既定補正して取り込んだ行の
// 警告の双方をこの構造で表す。配信中に1行の不備で全取込が失敗するのを避けつつ、silent にせず
// 「どの行を なぜ 落とした/補正した」かを戻り値で可視化する。
export type SkippedRow = {
  readonly rowNumber: number; // 1始まりのシート行番号(原因行の特定用)
  readonly title: string; // 行を識別するための手掛かり(ゲームタイトル)
  readonly reason: string; // スキップ理由(不変条件違反・時間解析失敗など)/ 既定補正の理由
};

// master「時間(JST)」列由来の予定開始時刻(ISO 8601)を gameId と組で持つ。
// LiveSchedule.entries 自動生成の post-trigger で scheduled 順序の決定に使う(空の場合は不定順)。
export type GameScheduledTiming = {
  readonly gameId: string;
  readonly scheduledTime: string;
};

export type ScheduleEndingDTO = {
  readonly title: string;
  readonly prepTimeSeconds: number;
  readonly estimateSeconds: number;
  readonly scheduledTime: string | undefined;
};

// マスタ取込の結果。収集できた Game と、スキップした行の情報、予定開始時刻を併せ持つ。
// backupGameIds は「種別=バックアップ」と分類された行の GameId 集合。Game 集約には属さない関心のため
// 別フィールドで持ち、post-trigger(LiveSchedule.entries 自動生成)が ProgressEntry.isBackup を立てるのに使う。
export type MasterCatalogResult = {
  readonly games: readonly Game[];
  readonly skipped: readonly SkippedRow[];
  readonly skippedGameIds: readonly string[];
  // 取り込みは成功したが軽微な補正(不正な「アスペクト比」を既定 16:9 で代替した等)を行った行の警告。
  // games には載る(取込は継続する)一方で、既定補正を silent にせず可視化するため skipped とは別に持つ。
  readonly warnings: readonly SkippedRow[];
  // 「時間(JST)」列が解釈できた game のみ ISO 8601 で保持する(列が無い・空・解析不能は省略)。
  readonly scheduledTimings: readonly GameScheduledTiming[];
  // 「種別=バックアップ」と分類された行の GameId(空・'schedule'・列無しは含めない)。
  readonly backupGameIds: readonly string[];
  readonly scheduleEnding: ScheduleEndingDTO | null;
};

// マスタtab(bundle 外で編集される実体カタログ)を読み Game へ変換する取込ゲートウェイ。
// Replicant 永続往復ではないため Repository と区別する。行レベルの不備は
// skipped に収集し、取込自体の失敗(ヘッダ不正・接続断・Sheets API エラー等)のみ Result.err とする。
// 失敗時は呼び出し側が直近の Replicant カタログを保持して継続する(代替フロー・影響遮断)。
export type MasterCatalogSource = {
  readonly fetchMaster: () => Promise<Result<MasterCatalogResult, AppError>>;
};
