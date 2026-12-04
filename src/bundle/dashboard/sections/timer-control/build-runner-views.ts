import type { ActiveRunDTO } from '@/application/run-observation-contract';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import type { RunnerStatus } from '@/domain/run/runner-status';
import { isTerminated } from '@/domain/run/runner-status';

// 走者 row 用の表示モデル。displayName 解決と「個別 5 操作の有効/無効」の素材を 1 か所に集約する。
// status: 走者個別の RunnerStatus (5 値)。row 内 5 button (▶/⏸/✓/✗/編集) の enabled 判定の入力。
// confirmed: finished | forfeit の derived 簡易フラグ (表示・並び替えロジックの利便)。
// present: ActiveRun.runnerStates に存在するか。catalog のみで run 未生成時は false。
// inCatalog: master catalog 内の runner role か。orphan (catalog 外完走済) との区別に使う。
export type RunnerRowView = {
  readonly id: string;
  readonly displayName: string;
  readonly status: RunnerStatus;
  readonly confirmed: boolean;
  readonly finishTimeSeconds: number | undefined;
  readonly present: boolean;
  readonly inCatalog: boolean;
};

// 走者 row 用の view を構築する。
// 走者 source は「catalog runner ∪ ActiveRun.runnerStates 走者」のユニオン
// (catalog 不在の完走済走者にも走者完走取消の経路を保証するため)。
// catalog のみに居る走者: 通常 (run 未生成時は present=false / status='notStarted' 相当)。
// runnerStates のみに居る走者: catalog 外完走済 → 「(未登録)」ラベル + revert 経路を確保。
// 両方に居る走者: catalog displayName + RunnerState status / finishTime。
// 並び順は catalog 走者を先頭・catalog 外完走者を末尾とし、catalog 内順序を維持する
// (運用上見慣れた順を変えない / 取り残し走者は最後にひとまとめで気付かせる)。
export const buildRunnerViews = (
  catalog: GameCatalogDTO | undefined,
  activeRun: ActiveRunDTO | undefined,
  gameId: string,
): readonly RunnerRowView[] => {
  if (gameId === '') return [];
  const game = catalog?.games.find((g) => g.id === gameId);
  // activeRun は「アクティブな走 1 本」で表示対象 game と一致するとは限らない
  // (進行遷移直後・別 game 表示時)。gameId を照合せず runnerStates を採用すると、
  // 別 game の走者状態が catalog 照合に失敗して全員 orphan「走者(未登録)」行として
  // 混入し、誤った revert 経路まで露出する。run.gameId が一致する run のみ採用する。
  const run = activeRun?.run;
  const runnerStates = run?.gameId === gameId ? run.runnerStates : [];
  const stateMap = new Map(runnerStates.map((rs) => [rs.performerId, rs]));
  const catalogRunners = (game?.performers ?? []).filter(
    (p) => p.role === 'runner',
  );
  const catalogIds = new Set(catalogRunners.map((p) => p.id));
  const catalogRows: readonly RunnerRowView[] = catalogRunners.map((p) => {
    const state = stateMap.get(p.id);
    const status: RunnerStatus = state?.status ?? 'notStarted';
    const confirmed = isTerminated(status);
    return {
      id: p.id,
      displayName: p.displayName,
      status,
      confirmed,
      finishTimeSeconds: state?.finishTimeSeconds,
      present: state !== undefined,
      inCatalog: true,
    };
  });
  const orphanRows: readonly RunnerRowView[] = runnerStates
    .filter((rs) => !catalogIds.has(rs.performerId))
    .map((rs) => ({
      id: rs.performerId,
      displayName: '走者(未登録)',
      status: rs.status,
      confirmed: isTerminated(rs.status),
      finishTimeSeconds: rs.finishTimeSeconds,
      present: true,
      inCatalog: false,
    }));
  return [...catalogRows, ...orphanRows];
};
