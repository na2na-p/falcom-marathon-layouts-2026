import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';

// 並べ替えの入力。並べ替え後の gameId 集合は LiveSchedule.reorder の事後条件(既存集合と過不足なく一致)を
// 満たす必要があり、それは LiveSchedule 側で検証される。
type ReorderEntriesInput = {
  readonly newOrder: readonly string[];
};

// DI 用の依存定義。本 UseCase は Replicant(SSOT)経由のため Gateway は持たず Repository のみに依存する。
// 計測中ガードは適用しない(編集系の独立性)ため runRepository は不要。
type ReorderEntriesUseCaseDeps = {
  readonly liveScheduleRepository: LiveScheduleRepository;
};

// 進行エントリの順序を NodeCG 上で直接入れ替える更新 UseCase。
// 順序入替は LiveSchedule.reorder に委譲し、状態(current/scheduled/cancelled/finished)は不変。
// 集合不変(既存集合との過不足なし)の検証は LiveSchedule.reorder → ProgressEntryList.reorder の責務。
// CQRS の更新側のみを担い、参照系(表示)は Replicant 購読で行う。失敗時は LiveScheduleRepository.save に
// 触れず直近 Replicant 状態を維持して継続する。再計算・LiveMirror 書き出しは extension のメッセージ
// ハンドラ責務であり本 UseCase は呼ばない。計測中ガードは本 UseCase の対象外。
export class ReorderEntriesUseCase {
  constructor(private readonly deps: ReorderEntriesUseCaseDeps) {}

  // 他 UseCase と一様に await できるよう Promise を返す。内部経路は Repository が同期(Replicant SSOT)のため
  // async/await を持たず Promise.resolve で包む。
  execute(input: ReorderEntriesInput): Promise<Result<void, AppError>> {
    return Promise.resolve(this.run(input));
  }

  private run(input: ReorderEntriesInput): Result<void, AppError> {
    // 未初期化 Replicant は domain 層 Repository 実装が空 LiveSchedule を返す(防御)。reconstruct 失敗
    // (永続データ破損)等の Result.error は伝播し、以降の save 系副作用は行わない。
    const loaded = this.deps.liveScheduleRepository.load();
    if (isErr(loaded)) return loaded;

    // 集合不一致(過不足・重複)は LiveSchedule.reorder が VALIDATION で返す(状態判定の二重定義を避ける)。
    const reordered = loaded.data.reorder(input.newOrder);
    if (isErr(reordered)) return reordered;

    const saved = this.deps.liveScheduleRepository.save(reordered.data);
    if (isErr(saved)) return saved;

    return ok(undefined);
  }
}
