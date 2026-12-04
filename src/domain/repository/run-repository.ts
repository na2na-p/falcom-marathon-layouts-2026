import type { GameId } from '@/domain/game/game-id';
import type { Run } from '@/domain/run/run';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

// 計測の Aggregate 永続化窓口。SSOT は Replicant・走は gameId 単位の Aggregate コレクション。
// 「現在の走」は LiveSchedule.currentEntry() の gameId から findByGameId で引く(集約境界をまたぐ事前条件確認に必要)。
// 表示用の経過秒は extension が別 Replicant にリアルタイム算出して書き込む責務であり、本 Repository の対象外。
export type RunRepository = {
  // gameId に対応する走を再構成して返す。未生成なら undefined(検索結果不在は失敗ではない)。
  readonly findByGameId: (gameId: GameId) => Result<Run | undefined, AppError>;
  // start でアンカー生成・stopRunner・pause/resume・誤停止訂正で得た新インスタンスを永続化する。
  readonly save: (run: Run) => Result<void, AppError>;
  // 進行の current 切替に伴う旧 Run の破棄。アクティブな Run が引数 gameId と一致するときのみ消去し、
  // 不一致(別ゲーム進行中)や未生成は no-op(idempotent)で ok を返す。
  // advance(closing→finished + 次→current)の連動で旧計測を確実に持ち越さないために用いる。
  readonly remove: (gameId: GameId) => Result<void, AppError>;
  // 全 Run の破棄。remove が gameId 一致時のみ消すのに対し、保持中の走を対象を問わず消去する
  // 明示のリセット専用操作(取込全置換=進行状態の完全リセット等)。未生成は no-op(idempotent)。
  readonly removeAll: () => Result<void, AppError>;
};
