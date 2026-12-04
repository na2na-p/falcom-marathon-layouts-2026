import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';

// 進行スケジュールから「配信枠を占有している active エントリ」を一意に選ぶ純関数。
// active は current(進行中)を最優先し、不在時のみ closing(走者完走後の枠継続)を採る。
// 集約不変条件で current/closing は同時に高々 1 件のため結果は一意。
// 選定則のずれを防ぐため、current-game-id 射影と run 画面で共有する。
type ActiveEntrySelection = {
  readonly entry: ProgressEntryDTO | undefined;
  readonly gameId: string | null;
};

export const selectActiveEntry = (
  schedule: LiveScheduleDTO | undefined,
): ActiveEntrySelection => {
  const entries = schedule?.entries ?? [];
  // current を優先し、不在時のみ closing を採る。ハンドオフ過渡で前枠の closing が配列先頭に
  // 残っていても新枠の current を掴めるよう、配列順ではなく status 優先で選ぶ。
  const active =
    entries.find((entry) => entry.status === 'current') ??
    entries.find((entry) => entry.status === 'closing');
  return {
    entry: active,
    gameId: active === undefined ? null : active.gameId,
  };
};
