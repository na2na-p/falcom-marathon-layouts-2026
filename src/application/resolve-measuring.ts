import { createGameId } from '@/domain/game/game-id';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';

// 進行の「現在」エントリの計測状態を集約境界をまたいで導出する共通ヘルパ。
// 進行操作 (AdvanceProgress / MoveToGame) で LiveSchedule の事前条件 (計測中ガード) を満たすため、
// runRepository.findByGameId から Run.timerStatus (per-runner state からの derived 値) を引いて
// running/paused のみ true へ写像する。
// 現在不在 (待機・空 schedule) や Run 未生成 (start 前) は計測中ではないため false を返す。
// LiveSchedule.advanceToNext / moveTo がプリミティブ measuring を受ける契約に整合させ、判定ロジックの
// 二重定義 (両 UseCase での個別実装) を回避する (関心の分離・DRY)。
export const resolveMeasuring = (
  snapshot: LiveScheduleDTO,
  runRepository: RunRepository,
): Result<boolean, AppError> => {
  const currentEntry = snapshot.entries.find(
    (entry) => entry.status === 'current',
  );
  if (currentEntry === undefined) return ok(false);

  // LiveSchedule の不変条件で gameId は妥当のはずだが、再検証を兼ねて Result を伝播する (防御)。
  const currentGameIdResult = createGameId(currentEntry.gameId);
  if (isErr(currentGameIdResult)) return currentGameIdResult;

  const runResult = runRepository.findByGameId(currentGameIdResult.data);
  if (isErr(runResult)) return runResult;
  const run = runResult.data;
  if (run === undefined) return ok(false);

  const status = run.timerStatus;
  return ok(status === 'running' || status === 'paused');
};
