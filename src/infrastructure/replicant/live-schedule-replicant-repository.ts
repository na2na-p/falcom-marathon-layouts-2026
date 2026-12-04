import { LiveSchedule, type LiveScheduleDTO } from '@/domain/progress/live-schedule';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import type { ErrorReporter } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

// LiveSchedule 集約の Replicant 永続化実装。進行操作は「現在を読み→新インスタンス→保存」の
// 不変フローのため load/save の最小契約だけを満たす。表示射影(currentGameId 等)は別系統で行うため対象外。
export class LiveScheduleReplicantRepository implements LiveScheduleRepository {
  constructor(
    private readonly replicant: ReplicantValueStore<LiveScheduleDTO>,
    private readonly errorReporter: ErrorReporter,
  ) {}

  // value 未初期化のとき空進行で安全に開始させる(NodeCG schema default が走るため通常は到達しない)。
  // 既存 DTO は LiveSchedule.reconstruct に委譲し、現在は高々1・GameId 一意などの不変条件を再検証する。
  // Run / GameCatalog と異なり reconstruct の INVARIANT を INTERNAL でラップせず素通しするのは意図的:
  // 「active=0 かつ scheduled 残存」は回復可能破損で、application 層が INVARIANT を判別して ensureCurrent
  // (先頭 scheduled を current へ昇格)で自己回復するため、code を握り潰すと回復経路が塞がる。
  load(): Result<LiveSchedule, AppError> {
    const dto = this.replicant.value;
    if (dto === undefined) return LiveSchedule.create({ entries: [] });
    return LiveSchedule.reconstruct(dto);
  }

  // 集約全置換書込。進行操作が常に新 LiveSchedule を返す不変フローのため部分書込は持たない。
  save(schedule: LiveSchedule): Result<void, AppError> {
    try {
      // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant API は .value への代入で永続化する仕様(外部 SDK 境界)
      this.replicant.value = schedule.toSnapshot();
      return ok(undefined);
    } catch (cause) {
      reportSafely(this.errorReporter, cause, 'live-schedule-replicant-repository');
      return err(
        appError('EXTERNAL', 'LiveSchedule の Replicant 書込に失敗しました', cause),
      );
    }
  }
}
