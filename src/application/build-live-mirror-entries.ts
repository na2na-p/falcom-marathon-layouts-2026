import type { CurrentRunAnchor } from '@/application/live-mirror-start-time-projection';
import { projectLiveMirrorStartTime } from '@/application/live-mirror-start-time-projection';
import type { LiveSchedulePublicationEntry } from '@/application/live-schedule-publisher';
import type { GameCatalog } from '@/domain/game/game-catalog';
import { createGameId } from '@/domain/game/game-id';
import type { LiveSchedule } from '@/domain/progress/live-schedule';
import { isOk } from '@/domain/shared/result';

// catalog から gameId に対応するタイトルを引く。GameId VO 構築が失敗するケース(不正 id)も含めて
// 「未解決=空文字」に倒し、ライブtab は空セルで表示する(書出しは止めない・ベストエフォート整合)。
const resolveGameTitle = (catalog: GameCatalog, gameId: string): string => {
  const gameIdResult = createGameId(gameId);
  if (!isOk(gameIdResult)) return '';
  return catalog.findById(gameIdResult.data)?.title ?? '';
};

// catalog から gameId に対応する予定時間(秒)を引く。タイトル解決と対称に、不正 id / catalog 不在は
// 0 に倒す(未解決行は 0 表示・書出しは止めないベストエフォート整合)。
const resolveEstimateSeconds = (
  catalog: GameCatalog,
  gameId: string,
): number => {
  const gameIdResult = createGameId(gameId);
  if (!isOk(gameIdResult)) return 0;
  return catalog.findById(gameIdResult.data)?.estimate ?? 0;
};

// catalog から gameId に対応するカテゴリを引く。タイトル解決と対称に、不正 id / catalog 不在 / 未設定は
// 空文字に倒す(未解決行は空セル・書出しは止めないベストエフォート整合)。
const resolveCategory = (catalog: GameCatalog, gameId: string): string => {
  const gameIdResult = createGameId(gameId);
  if (!isOk(gameIdResult)) return '';
  return catalog.findById(gameIdResult.data)?.category ?? '';
};

// catalog から gameId に対応する機種(platform)を引く。タイトル解決と対称に、不正 id / catalog 不在 / 未設定は
// 空文字に倒す(未解決行は空セル・書出しは止めないベストエフォート整合)。
const resolvePlatform = (catalog: GameCatalog, gameId: string): string => {
  const gameIdResult = createGameId(gameId);
  if (!isOk(gameIdResult)) return '';
  return catalog.findById(gameIdResult.data)?.platform ?? '';
};

// catalog から gameId に対応する走者(role=runner)の表示名を順序保持で引く。タイトル解決と対称に、
// 不正 id / catalog 不在は空配列に倒す(未解決行は走者列が空セルになる)。
const resolveRunnerNames = (
  catalog: GameCatalog,
  gameId: string,
): readonly string[] => {
  const gameIdResult = createGameId(gameId);
  if (!isOk(gameIdResult)) return [];
  const game = catalog.findById(gameIdResult.data);
  if (game === undefined) return [];
  return game.runners
    .map((performer) => performer.displayName);
};

export const buildLiveMirrorEntries = (
  schedule: LiveSchedule,
  catalog: GameCatalog,
  currentRun: CurrentRunAnchor | undefined,
): readonly LiveSchedulePublicationEntry[] => {
  const entries = schedule.toSnapshot().entries.filter(
    (entry) => entry.status !== 'cancelled',
  );
  return entries.map((entry) => ({
    startTime: projectLiveMirrorStartTime(entry, currentRun),
    gameTitle: resolveGameTitle(catalog, entry.gameId),
    category: resolveCategory(catalog, entry.gameId),
    runnerNames: resolveRunnerNames(catalog, entry.gameId),
    platform: resolvePlatform(catalog, entry.gameId),
    estimateSeconds: resolveEstimateSeconds(catalog, entry.gameId),
  }));
};
