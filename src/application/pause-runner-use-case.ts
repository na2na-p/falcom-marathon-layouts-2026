import { createGameId } from '@/domain/game/game-id';
import { createPerformerId } from '@/domain/performer/performer-id';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';
import { createWallClockTime } from '@/domain/time/wall-clock-time';

// 走者個別一時停止 入力。当該走者を running → paused に遷移させる。
type PauseRunnerInput = {
  readonly gameId: string;
  readonly performerId: string;
  readonly now: string;
};

type PauseRunnerUseCaseDeps = {
  readonly runRepository: RunRepository;
};

// 走者個別一時停止 UseCase。Run.pauseRunner に薄く委譲する。集約全体には波及せず当該走者のみ遷移
// させる (master shortcut でなく per-runner の操作)。再計算・LiveMirror 書き出しは extension の
// メッセージハンドラ責務。
export class PauseRunnerUseCase {
  constructor(private readonly deps: PauseRunnerUseCaseDeps) {}

  execute(input: PauseRunnerInput): Promise<Result<void, AppError>> {
    return Promise.resolve(this.run(input));
  }

  private run(input: PauseRunnerInput): Result<void, AppError> {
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
          `PauseRunner: 対象 Run が存在しない(gameId=${gameIdResult.data})`,
        ),
      );
    }

    const pausedResult = run.pauseRunner(
      performerIdResult.data,
      nowResult.data,
    );
    if (isErr(pausedResult)) return pausedResult;

    const saved = this.deps.runRepository.save(pausedResult.data);
    if (isErr(saved)) return saved;

    return ok(undefined);
  }
}
