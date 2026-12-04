import { createGameId } from '@/domain/game/game-id';
import type { LiveSchedule } from '@/domain/progress/live-schedule';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';

// scheduledStartTime は ISO 8601 文字列。任意項目とし、undefined は上書きの解除を表す
// (null/undefined 共に解除意図)。設定は LiveSchedule.overrideScheduledTime に、解除は
// LiveSchedule.clearOverride に委譲し、本 UseCase 側では入力の分岐のみを行う。
type OverrideScheduledTimeInput = {
  readonly gameId: string;
  readonly scheduledStartTime?: string;
};

// DI 用の依存定義。本 UseCase は Replicant(SSOT)経由のため Gateway は持たず Repository のみに依存する。
// 計測中ガードは適用しない(編集系の独立性)ため runRepository は不要。
type OverrideScheduledTimeUseCaseDeps = {
  readonly liveScheduleRepository: LiveScheduleRepository;
};

// 指定エントリの開始予定時刻を手動上書きする更新 UseCase。
// 上書きは LiveSchedule.overrideScheduledTime に委譲し、ISO 解釈・対象不在の判定は集約側で行う。CQRS の
// 更新側のみを担い、参照系(表示)は Replicant 購読で行う。失敗時は LiveScheduleRepository.save に
// 触れず直近 Replicant 状態を維持して継続する。再計算は本 UseCase 内では呼ばず
// extension のメッセージハンドラが連鎖実行する(手動上書きは再計算で潰さず尊重)。
// LiveMirror 書き出しも extension の自律処理であり本 UseCase は呼ばない。計測中ガードは
// 本 UseCase の対象外(編集系の独立性)。
export class OverrideScheduledTimeUseCase {
  constructor(private readonly deps: OverrideScheduledTimeUseCaseDeps) {}

  // 他 UseCase と一様に await できるよう Promise を返す。内部経路は Repository が同期(Replicant SSOT)のため
  // async/await を持たず Promise.resolve で包む。
  execute(
    input: OverrideScheduledTimeInput,
  ): Promise<Result<void, AppError>> {
    return Promise.resolve(this.run(input));
  }

  private run(input: OverrideScheduledTimeInput): Result<void, AppError> {
    // VO 境界の早期失敗。空文字等の primitive 違反は load より前に弾き、Repository を無駄に叩かない。
    const gameIdResult = createGameId(input.gameId);
    if (isErr(gameIdResult)) return gameIdResult;

    // 未初期化 Replicant は domain 層 Repository 実装が空 LiveSchedule を返す(防御)。reconstruct 失敗
    // (永続データ破損)等の Result.error は伝播し、以降の save 系副作用は行わない。
    const loaded = this.deps.liveScheduleRepository.load();
    if (isErr(loaded)) return loaded;

    // scheduledStartTime=undefined は上書きの解除意図。設定/解除の判定は本 UseCase の責務で、
    // 不在判定・ISO 解釈・べき等性はそれぞれ集約のメソッドへ委譲する(状態判定を二重化しない)。
    const applied: Result<LiveSchedule, AppError> =
      input.scheduledStartTime === undefined
        ? loaded.data.clearOverride(input.gameId)
        : loaded.data.overrideScheduledTime(
            input.gameId,
            input.scheduledStartTime,
          );
    if (isErr(applied)) return applied;

    const saved = this.deps.liveScheduleRepository.save(applied.data);
    if (isErr(saved)) return saved;

    return ok(undefined);
  }
}
