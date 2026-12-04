import type { LiveSchedule } from '@/domain/progress/live-schedule';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

// 進行の Aggregate 永続化窓口。SSOT は Replicant・read/write 単位は LiveSchedule 集約全体。
// 進行操作(前進・移動・差込・スキップ・並替・上書き・完了/誤停止訂正)はいずれも「現在を読み→新インスタンス→保存」
// の不変フロー。参照系(graphics 表示)は本 interface を経由せず Replicant 購読で直接行う。
export type LiveScheduleRepository = {
  // 現在の進行集約を再構成して返す。進行操作の更新前読込として用いる。
  readonly load: () => Result<LiveSchedule, AppError>;
  // 進行操作で得た新インスタンスを永続化する(集約単位の全置換書込)。
  readonly save: (schedule: LiveSchedule) => Result<void, AppError>;
};
