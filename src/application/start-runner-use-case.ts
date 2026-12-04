import { createGameId } from '@/domain/game/game-id';
import { createPerformerId } from '@/domain/performer/performer-id';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';
import { createWallClockTime } from '@/domain/time/wall-clock-time';

// 走者個別 Start 入力。当該走者を notStarted → running へ遷移させる。アンカー未設定なら本走者の
// Start 時刻でアンカーを生成する (per-runner UI でひとり目を起動した瞬間が race の基準時刻となる)。
type StartRunnerInput = {
  readonly gameId: string;
  readonly performerId: string;
  readonly now: string;
};

type StartRunnerUseCaseDeps = {
  readonly runRepository: RunRepository;
};

// 走者個別 Start UseCase。Run.startRunner に薄く委譲し集約境界 (走者存在確認・遷移整合) は domain
// に任せる。CQRS の更新側のみを担い参照系は Replicant 購読で行う。再計算・LiveMirror 書き出しは
// extension のメッセージハンドラ責務 (関心の分離)。
export class StartRunnerUseCase {
  constructor(private readonly deps: StartRunnerUseCaseDeps) {}

  execute(input: StartRunnerInput): Promise<Result<void, AppError>> {
    return Promise.resolve(this.run(input));
  }

  private run(input: StartRunnerInput): Result<void, AppError> {
    const gameIdResult = createGameId(input.gameId);
    if (isErr(gameIdResult)) return gameIdResult;
    const performerIdResult = createPerformerId(input.performerId);
    if (isErr(performerIdResult)) return performerIdResult;
    const nowResult = createWallClockTime(input.now);
    if (isErr(nowResult)) return nowResult;

    const foundResult = this.deps.runRepository.findByGameId(gameIdResult.data);
    if (isErr(foundResult)) return foundResult;
    const run = foundResult.data;
    if (run === undefined) {
      return err(
        appError(
          'NOT_FOUND',
          `StartRunner: 対象 Run が存在しない(gameId=${gameIdResult.data})`,
        ),
      );
    }

    const startedResult = run.startRunner(
      performerIdResult.data,
      nowResult.data,
    );
    if (isErr(startedResult)) return startedResult;

    const saved = this.deps.runRepository.save(startedResult.data);
    if (isErr(saved)) return saved;

    return ok(undefined);
  }
}
