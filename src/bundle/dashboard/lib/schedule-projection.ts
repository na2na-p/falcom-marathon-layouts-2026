import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';

type ScheduleEntryTitle = (gameId: string) => string;

// 進行スケジュール「pending モード」の中核データ型。
// reorder: 並び順のスナップショット(絶対) / insertBackup: 末尾以外も含む差込 / skip: 進行スキップ + undo /
// advance: closing→finished + 次の予定先頭→current の昇格 (commit 時 advanceFromClosing 送信)。
// advance は他編集と相互排他で扱い、UI 上は誤押下を防ぐため pending 化する。
export type PendingChange =
  | { readonly kind: 'reorder'; readonly orderedIds: readonly string[] }
  | {
      readonly kind: 'insertBackup';
      readonly gameId: string;
      readonly position: number;
    }
  | {
      readonly kind: 'skip';
      readonly gameId: string;
      readonly undo: boolean;
    }
  | { readonly kind: 'returnBackup'; readonly gameId: string }
  | {
      readonly kind: 'advance';
      readonly gameId: string;
    };

export type ScheduleProjection = {
  readonly entries: readonly ProgressEntryDTO[];
  readonly uncommittedGameIds: ReadonlySet<string>;
};

export const liveCurrentEntry = (
  entries: readonly ProgressEntryDTO[],
): ProgressEntryDTO | undefined =>
  entries.find((entry) => entry.status === 'current' || entry.status === 'closing');

export const liveNextScheduledEntry = (
  entries: readonly ProgressEntryDTO[],
): ProgressEntryDTO | undefined => entries.find((entry) => entry.status === 'scheduled');

export const pendingChangeDescription = (
  change: PendingChange,
  titleFor: ScheduleEntryTitle,
): string => {
  if (change.kind === 'reorder') {
    return `ゲームの順番を「${change.orderedIds.map(titleFor).join('」→「')}」に準備`;
  }
  if (change.kind === 'insertBackup') return `「${titleFor(change.gameId)}」を予定に追加する準備`;
  if (change.kind === 'returnBackup') return `「${titleFor(change.gameId)}」をバックアッププールに戻す準備`;
  if (change.kind === 'advance') {
    return `「${titleFor(change.gameId)}」の進行を終了して次へ切替（反映後、このゲームの計測結果はこの画面から修正できません）`;
  }
  return change.undo
    ? `「${titleFor(change.gameId)}」の中止を取り消す準備`
    : `「${titleFor(change.gameId)}」の中止を準備`;
};

// 純関数: base entries に pending changes を queue 順に重ねた projection を返す。
// - reorder は orderedIds に存在しない id を末尾へ温存し、replay 中の不整合(insertBackup 後の reorder)を吸収する。
// - insertBackup は projection 上 scheduled の架空 entry として描画されるよう最小フィールドだけ持たせる。
// - skip は status を 'cancelled' / undo は 'scheduled' へ戻す(他フィールドは触らない)。
// プロジェクト規約により破壊的操作禁止のため、reduce で純粋な値オブジェクトを積み上げる方針を取る。
type ProjectionAcc = {
  readonly entries: readonly ProgressEntryDTO[];
  readonly uncommittedGameIds: readonly string[];
};

export const projectSchedule = (
  baseEntries: readonly ProgressEntryDTO[],
  changes: readonly PendingChange[],
): ScheduleProjection => {
  const seed: ProjectionAcc = {
    entries: baseEntries,
    uncommittedGameIds: [],
  };
  const acc = changes.reduce<ProjectionAcc>(
    (state, change) => applyChange(state, change),
    seed,
  );
  return {
    entries: acc.entries,
    uncommittedGameIds: new Set(acc.uncommittedGameIds),
  };
};

const applyChange = (
  state: ProjectionAcc,
  change: PendingChange,
): ProjectionAcc => {
  if (change.kind === 'reorder') {
    // orderedIds の順で抽出 → 残余を末尾へ温存することで replay 中の不整合を吸収する。
    const byId = new Map(state.entries.map((e) => [e.gameId, e]));
    const sequenced = change.orderedIds
      .map((id) => byId.get(id))
      .filter((entry) => entry !== undefined);
    const takenIds = new Set(sequenced.map((e) => e.gameId));
    const leftover = state.entries.filter((e) => !takenIds.has(e.gameId));
    const nextEntries = [...sequenced, ...leftover];
    // 並べ替え前後で index が実際に変わった行だけを未反映集合へ積む。全 orderedIds を触ると
    // 動いていない行・current 行にも「未反映」マーカーが付くため、前後 index を突き合わせて絞る。
    const previousIndex = new Map(state.entries.map((e, i) => [e.gameId, i]));
    const touched = nextEntries
      .filter((e, i) => previousIndex.get(e.gameId) !== i)
      .map((e) => e.gameId);
    return {
      entries: nextEntries,
      uncommittedGameIds: [...state.uncommittedGameIds, ...touched],
    };
  }
  if (change.kind === 'insertBackup') {
    if (state.entries.some((entry) => entry.gameId === change.gameId)) {
      return { ...state, uncommittedGameIds: [...state.uncommittedGameIds, change.gameId] };
    }
    const synth: ProgressEntryDTO = {
      gameId: change.gameId,
      status: 'scheduled',
      isBackup: true,
    };
    const clamped = clampPosition(change.position, state.entries.length);
    return {
      entries: [
        ...state.entries.slice(0, clamped),
        synth,
        ...state.entries.slice(clamped),
      ],
      uncommittedGameIds: [...state.uncommittedGameIds, change.gameId],
    };
  }
  if (change.kind === 'advance') {
    return {
      entries: state.entries,
      uncommittedGameIds: [...state.uncommittedGameIds, change.gameId],
    };
  }
  if (change.kind === 'returnBackup') {
    return {
      entries: state.entries.filter((entry) => entry.gameId !== change.gameId),
      uncommittedGameIds: [...state.uncommittedGameIds, change.gameId],
    };
  }
  // skip / undo: 同じ gameId の entry を 1 件だけ更新する(他フィールドは保持)。
  return {
    entries: state.entries.map((entry) =>
      entry.gameId === change.gameId
        ? { ...entry, status: change.undo ? 'scheduled' : 'cancelled' }
        : entry,
    ),
    uncommittedGameIds: [...state.uncommittedGameIds, change.gameId],
  };
};

const clampPosition = (position: number, length: number): number => {
  if (position < 0) return 0;
  if (position > length) return length;
  return position;
};
