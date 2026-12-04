import type { GameId } from '@/domain/game/game-id';
import { createGameId } from '@/domain/game/game-id';
import type { LiveSchedule } from '@/domain/progress/live-schedule';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { Run } from '@/domain/run/run';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, isOk, ok } from '@/domain/shared/result';
import { createWallClockTime } from '@/domain/time/wall-clock-time';

// 再計算オーケストレーションの入力。基準時刻は ISO 8601(タイムゾーン付き)で受ける。
// extension 側で取得した壁時計時刻を境界で文字列として受け、UseCase 内で VO 化する(集約外生成禁止に整合)。
type RecalculateScheduledStartTimeInput = {
  readonly now: string;
};

// 再計算オーケストレーションの出力。永続化済の新スケジュールは Replicant 購読側が読むため、
// 呼出側へは warnings のみ返却して通知/派生処理は extension 責務とする。
type RecalculateScheduledStartTimeResult = {
  readonly warnings: readonly string[];
};

type RecalculateScheduledStartTimeUseCaseDeps = {
  readonly liveScheduleRepository: LiveScheduleRepository;
  readonly runRepository: RunRepository;
  readonly gameCatalogRepository: GameCatalogRepository;
};

// 進行 / 走 / カタログを横断して開始予定時刻を再計算する更新 UseCase。
// 多くの更新 UseCase の事後トリガーの実体で、extension が他 UseCase 実行後に本 UseCase を呼ぶ。
// mirror 等の派生処理は extension 自律処理に委ね、本 UseCase からは呼ばない
// (関心の分離)。Calculator(横断 Domain Service)は同期関数で集約境界を越える
// 参照を関数 lookup で抽象化しているため、Run の非同期取得は事前構築して同期 lookup へ畳む。
// 失敗時は LiveScheduleRepository.save を呼ばず Result.error を伝播し、直近の
// Replicant 状態を維持して継続できるようにする。
export class RecalculateScheduledStartTimeUseCase {
  constructor(
    private readonly deps: RecalculateScheduledStartTimeUseCaseDeps,
  ) {}

  async execute(
    input: RecalculateScheduledStartTimeInput,
  ): Promise<Result<RecalculateScheduledStartTimeResult, AppError>> {
    const nowResult = createWallClockTime(input.now);
    if (isErr(nowResult)) return nowResult;

    const scheduleResult = this.deps.liveScheduleRepository.load();
    if (isErr(scheduleResult)) return scheduleResult;

    const catalogResult = this.deps.gameCatalogRepository.load();
    if (isErr(catalogResult)) return catalogResult;

    const schedule = scheduleResult.data;
    const catalog = catalogResult.data;

    const runMapResult = await this.buildRunMap(schedule);
    if (isErr(runMapResult)) return runMapResult;
    const runMap = runMapResult.data;

    // Calculator は純関数で集約境界の参照を関数 lookup として受け、状態を持たない。
    const recalcResult = schedule.recalculatePlannedStarts(
      (gameId) => runMap.get(gameId),
      (gameId) => catalog.findById(gameId),
      nowResult.data,
    );
    if (isErr(recalcResult)) return recalcResult;

    const saved = this.deps.liveScheduleRepository.save(
      recalcResult.data.schedule,
    );
    if (isErr(saved)) return saved;

    return ok({ warnings: recalcResult.data.warnings });
  }

  // schedule の全 entries から GameId VO を抽出し、findByGameId を並列実行して Run map を構築する。
  // Calculator は同期関数のため非同期 lookup を直接渡せず、事前に Map<GameId, Run | undefined> へ畳む。
  // findByGameId 自体は現状同期だが、将来の非同期化(EXTERNAL 復旧待ち等)を見越して
  // Promise.all で抽象的に受ける。最初に出現した取得失敗を Result.error として伝播する。
  private async buildRunMap(
    schedule: LiveSchedule,
  ): Promise<Result<ReadonlyMap<GameId, Run | undefined>, AppError>> {
    const entries = schedule.toSnapshot().entries;
    const results = await Promise.all(
      entries.map(
        (
          entry,
        ): Promise<Result<readonly [GameId, Run | undefined], AppError>> => {
          const gameIdResult = createGameId(entry.gameId);
          if (isErr(gameIdResult)) return Promise.resolve(gameIdResult);
          const found = this.deps.runRepository.findByGameId(gameIdResult.data);
          if (isErr(found)) return Promise.resolve(found);
          return Promise.resolve(ok([gameIdResult.data, found.data] as const));
        },
      ),
    );
    const failure = results.find(isErr);
    if (failure !== undefined) return err(failure.error);
    const pairs = results.flatMap((r) => (isOk(r) ? [r.data] : []));
    return ok(new Map(pairs));
  }
}
