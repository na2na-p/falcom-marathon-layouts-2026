import type { GameCatalog } from '@/domain/game/game-catalog';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

// ゲームマスタの Aggregate 永続化窓口。SSOT は Replicant・read/write 単位はカタログ集約全体。
// 参照系(graphics/dashboard 表示)は本 interface を経由せず Replicant 購読で直接行う(CQRS)。
// 失敗は例外を投げず Result.err で返し、呼び出し側ハンドラが直近の Replicant 状態を維持して継続できるようにする。
export type GameCatalogRepository = {
  // 現在のカタログ集約を再構成して返す。差分マージ・差込前検証の元情報として更新前に読む。
  readonly load: () => Result<GameCatalog, AppError>;
  // 差分マージ・全置換・プロフィール更新で得た新カタログを永続化する(集約単位の全置換書込)。
  readonly save: (catalog: GameCatalog) => Result<void, AppError>;
};
