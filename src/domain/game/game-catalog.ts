import type { GameDTO } from '@/domain/game/game';
import { Game } from '@/domain/game/game';
import type { GameId } from '@/domain/game/game-id';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import { findDuplicates } from '@/domain/shared/find-duplicates';
import type { Result } from '@/domain/shared/result';
import { err, isErr, isOk, ok } from '@/domain/shared/result';

// Replicant に載せるプレーン JSON 表現。toSnapshot ⇔ reconstruct で往復する永続化境界の DTO。
// カタログ全体を1つのオブジェクトで表し、Replicant ルート/将来の付帯情報に拡張しやすくする。
export type GameCatalogDTO = {
  readonly games: readonly GameDTO[];
};

// GameId をキーにした entry 配列へ変換する。Map 構築の共通材料(後勝ち解消もこの順序に従う)。
const toEntries = (
  games: readonly Game[],
): readonly (readonly [GameId, Game])[] =>
  games.map((game) => [game.id, game]);

// ゲームマスタ(Game 集約)の集合を表す First Class Collection。
// GameId をキーに一意・順序非保持で保持する。不変であり、マージ系操作は新インスタンスを返す。
// 責務は「整合した実体集合の保持と GameId 一意性」に限定する。接続断・不正行への耐性は
// 取込サービス側の責務であり、本 FCC は関心を持たない(関心の分離)。
export class GameCatalog {
  private constructor(
    private readonly gamesById: ReadonlyMap<GameId, Game>,
  ) {}

  // 検証済み Game 群からカタログを生成する。GameId 重複は整合性違反として VALIDATION で拒否する
  // (差分取込/全置換の後勝ち解消とは異なり、明示的な構築では不整合を呼び出し側へ surface する)。
  static create(games: readonly Game[]): Result<GameCatalog, AppError> {
    const duplicates = findDuplicates(games.map((game) => game.id));
    if (duplicates.length > 0) {
      return err(
        appError(
          'VALIDATION',
          `GameId がカタログ内で重複しています: ${duplicates.join(', ')}`,
        ),
      );
    }
    return ok(new GameCatalog(new Map(toEntries(games))));
  }

  // 永続化済み DTO から復元する。各 Game を不変条件付きで再検証し、GameId 一意性も再検証する。
  // 復元不能(いずれかの不変条件違反)は VALIDATION とする。
  static reconstruct(dto: GameCatalogDTO): Result<GameCatalog, AppError> {
    const results = dto.games.map((gameDto) => Game.reconstruct(gameDto));
    const messages = results.flatMap((result) =>
      isErr(result) ? [result.error.message] : [],
    );
    if (messages.length > 0) {
      return err(appError('VALIDATION', messages.join(' / ')));
    }
    const games = results.flatMap((result) => (isOk(result) ? [result.data] : []));
    return GameCatalog.create(games);
  }

  // 差分取込。GameId をキーに既存は更新・未知は追加した新カタログを返す。
  // 既存→差分の順で Map を構築するため、同一 GameId は差分側(後勝ち)で解消される。
  mergeDelta(games: readonly Game[]): GameCatalog {
    const merged = new Map([...this.gamesById, ...toEntries(games)]);
    return new GameCatalog(merged);
  }

  // 全置換(初期化・非常時)。既存を破棄し渡された Game 群だけで構成した新カタログを返す。
  // エラーチャネルを持たないため、重複 GameId は後勝ちで解消する。
  replaceAll(games: readonly Game[]): GameCatalog {
    return new GameCatalog(new Map(toEntries(games)));
  }

  // GameId に対応する Game を返す。不在は正常な検索結果として undefined を返す(失敗ではない)。
  findById(id: GameId): Game | undefined {
    return this.gamesById.get(id);
  }

  toSnapshot(): GameCatalogDTO {
    return {
      games: [...this.gamesById.values()].map((game) => game.toSnapshot()),
    };
  }
}
