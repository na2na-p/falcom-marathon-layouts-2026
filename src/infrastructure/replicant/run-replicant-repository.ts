import type { ActiveRunDTO } from '@/application/run-observation-contract';
import { createGameId, type GameId } from '@/domain/game/game-id';
import type { RunRepository } from '@/domain/repository/run-repository';
import { Run } from '@/domain/run/run';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isOk, ok } from '@/domain/shared/result';
import type { ErrorReporter } from '@/infrastructure/error-reporting/error-reporter';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

// Run 集約の Replicant 永続化実装。「アクティブな走 1 本」を
// {run: RunDTO | null} のラッパで保持し、findByGameId は activeRun.gameId と引数の一致で 0/1 件を判定する。
// 完了した走は本 Replicant ではなく liveSchedule の ProgressEntry へ吸収するため、本実装には残らない。
export class RunReplicantRepository implements RunRepository {
  constructor(
    private readonly replicant: ReplicantValueStore<ActiveRunDTO>,
    private readonly errorReporter: ErrorReporter,
  ) {}

  // 不在(未宣言・走なし・別走進行中)は失敗ではなく undefined。
  // 一致経路に入ったときのみ Run.reconstruct を呼ぶ。reconstruct の Result.error は
  // 永続化境界の破損相当として INTERNAL でラップして上位へ伝える。
  findByGameId(gameId: GameId): Result<Run | undefined, AppError> {
    const wrapper = this.replicant.value;
    if (wrapper === undefined) return ok(undefined);
    if (wrapper.run === null) return ok(undefined);
    if (wrapper.run.gameId !== gameId) return ok(undefined);
    const reconstructed = Run.reconstruct(wrapper.run);
    if (!isOk(reconstructed)) {
      return err(
        appError(
          'INTERNAL',
          'Run の Replicant 復元に失敗しました',
          reconstructed.error,
        ),
      );
    }
    return ok(reconstructed.data);
  }

  // アクティブな走の置き換え書込。RunDTO を {run: ...} で包んで schema TOP に合わせる。
  save(run: Run): Result<void, AppError> {
    try {
      // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant API は .value への代入で永続化する仕様(外部 SDK 境界)
      this.replicant.value = { run: run.toSnapshot() };
      return ok(undefined);
    } catch (cause) {
      reportSafely(this.errorReporter, cause, 'run-replicant-repository');
      return err(
        appError('EXTERNAL', 'Run の Replicant 書込に失敗しました', cause),
      );
    }
  }

  // リセット専用の全 Run 破棄。「アクティブな走 1 本」モデルのため保持中の run.gameId を解決して
  // remove に委譲する。未宣言 / 既に null は no-op(idempotent)。永続 DTO の gameId が VO 不変条件を
  // 満たさない場合は err を返す(破損相当・呼出側の best-effort 判断に委ねる)。
  removeAll(): Result<void, AppError> {
    const wrapper = this.replicant.value;
    if (wrapper?.run == null) return ok(undefined);
    const gameIdResult = createGameId(wrapper.run.gameId);
    if (!isOk(gameIdResult)) return gameIdResult;
    return this.remove(gameIdResult.data);
  }

  // 進行 advance に伴う旧 Run の破棄。引数 gameId が現在保持中の run.gameId と一致するときのみ
  // {run: null} に書き戻す。不一致 / 未宣言 / 既に null は no-op(idempotent)で ok を返す。
  remove(gameId: GameId): Result<void, AppError> {
    const wrapper = this.replicant.value;
    if (wrapper?.run == null) return ok(undefined);
    if (wrapper.run.gameId !== gameId) return ok(undefined);
    try {
      // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant API は .value への代入で永続化する仕様(外部 SDK 境界)
      this.replicant.value = { run: null };
      return ok(undefined);
    } catch (cause) {
      reportSafely(this.errorReporter, cause, 'run-replicant-repository');
      return err(
        appError('EXTERNAL', 'Run の Replicant 削除に失敗しました', cause),
      );
    }
  }
}
