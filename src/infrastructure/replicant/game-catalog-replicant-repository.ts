import { GameCatalog, type GameCatalogDTO } from '@/domain/game/game-catalog';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isOk, ok } from '@/domain/shared/result';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import type { ErrorReporter } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

// GameCatalog 集約の Replicant 永続化実装。NodeCG Replicant<GameCatalogDTO> を構造的に受けて
// toSnapshot ⇔ reconstruct で DTO と Aggregate を往復させる。CQRS により参照系は本実装を経由しない。
export class GameCatalogReplicantRepository implements GameCatalogRepository {
  constructor(
    private readonly replicant: ReplicantValueStore<GameCatalogDTO>,
    private readonly errorReporter: ErrorReporter,
  ) {}

  // value 未初期化(NodeCG schema default 走行前 / 宣言直後)は空カタログを返して安全に継続させる。
  // 既存 DTO がある場合は GameCatalog.reconstruct に委譲し、各 Game の不変条件と GameId 一意性を再検証する。
  // reconstruct の Result.error は永続化境界の破損相当として INTERNAL でラップして上位へ伝える
  // (RunReplicantRepository と同方針・生の VALIDATION を素通ししない)。
  load(): Result<GameCatalog, AppError> {
    const dto = this.replicant.value;
    if (dto === undefined) return GameCatalog.create([]);
    const reconstructed = GameCatalog.reconstruct(dto);
    if (!isOk(reconstructed)) {
      return err(
        appError(
          'INTERNAL',
          'GameCatalog の Replicant 復元に失敗しました',
          reconstructed.error,
        ),
      );
    }
    return ok(reconstructed.data);
  }

  // 集約全置換書込(差分マージ・全置換・プロフィール更新の確定状態)。NodeCG の schema 違反は
  // 代入時例外として現れるため try/catch で受け、外部システム由来の失敗として EXTERNAL でラップする。
  save(catalog: GameCatalog): Result<void, AppError> {
    try {
      // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant API は .value への代入で永続化する仕様(外部 SDK 境界・他の書込手段が存在しない)
      this.replicant.value = catalog.toSnapshot();
      return ok(undefined);
    } catch (cause) {
      reportSafely(this.errorReporter, cause, 'game-catalog-replicant-repository');
      return err(
        appError('EXTERNAL', 'GameCatalog の Replicant 書込に失敗しました', cause),
      );
    }
  }
}
