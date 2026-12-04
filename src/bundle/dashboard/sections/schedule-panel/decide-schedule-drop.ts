import { arrayMove } from '@dnd-kit/sortable';

// Backup pool item の dnd id prefix。Schedule の素の gameId と衝突せず一意に判別するための
// 慣用句として固定する (decideScheduleDrop の判定で参照)。
export const BACKUP_DRAG_ID_PREFIX = 'backup:';
export type BackupDropSide = 'before' | 'after';

// drag end の結果として「何が起こるべきか」を表す純粋な値オブジェクト。
// reorder: 既存スケジュール内の並び替え (順序のみ変更)
// insertBackup: pool → schedule の差込 (position は LiveSchedule.insertBackup と同義で 0..length)
// noop: 同位置・自身上・別容器戻し・id 不正など、副作用を起こさないケース
type ScheduleDropDecision =
  | { readonly kind: 'reorder'; readonly orderedIds: readonly string[] }
  | {
      readonly kind: 'insertBackup';
      readonly gameId: string;
      readonly position: number;
    }
  | { readonly kind: 'noop' };

// drag end のロジックを dnd-kit / React から切り離した純関数 (単体テストの第一級対象)。
// scheduleIds: 現在のスケジュール並び (gameId の配列)
// scheduledIds: 上のうち status==='scheduled' な gameId 集合 (並べ替え可能な tier)。tier 不変条件の UI 側
//   ガードに用いる: reorder は scheduled 同士のみ・insertBackup の drop 先も scheduled 行に限る。
// activeId: ドラッグ元 id (Schedule は素の gameId, Backup は `backup:` prefix 付き)
// overId: ドロップ先 id (同 prefix 規則・undefined はリスト外ドロップ)
export const decideScheduleDrop = (params: {
  readonly scheduleIds: readonly string[];
  readonly scheduledIds: ReadonlySet<string>;
  readonly activeId: string;
  readonly overId: string | undefined;
  readonly backupSide: BackupDropSide | undefined;
}): ScheduleDropDecision => {
  const { scheduleIds, scheduledIds, activeId, overId, backupSide } = params;
  if (overId === undefined) return { kind: 'noop' };

  const activeIsBackup = activeId.startsWith(BACKUP_DRAG_ID_PREFIX);
  const overIsBackup = overId.startsWith(BACKUP_DRAG_ID_PREFIX);

  if (activeIsBackup) {
    if (backupSide === undefined) return { kind: 'noop' };
    // pool 内並び替えは UI 上の意味を持たない (順序は master catalog 登録順で固定)。
    if (overIsBackup) return { kind: 'noop' };
    const gameId = activeId.slice(BACKUP_DRAG_ID_PREFIX.length);
    if (gameId === '') return { kind: 'noop' };
    // drop zone は scheduled(予定)行のみ。非 scheduled 位置への差込は tier 越境として拒否する
    // (完了/進行中/中止済みの列へバックアップを割り込ませない)。
    if (!scheduledIds.has(overId)) return { kind: 'noop' };
    const position = scheduleIds.indexOf(overId);
    if (position < 0) return { kind: 'noop' };
    return { kind: 'insertBackup', gameId, position: position + (backupSide === 'after' ? 1 : 0) };
  }

  // schedule → pool の drag は処理しない (skip API は「進行スキップ」で pool 戻しではない)。
  if (overIsBackup) return { kind: 'noop' };

  if (activeId === overId) return { kind: 'noop' };
  // reorder は scheduled tier 内でのみ許可する。active/over いずれかが非 scheduled なら tier 越境のため noop
  // (drag handle 非表示と合わせた UI 側の二重防御・最終的な担保は LiveSchedule.reorder の tier 不変条件)。
  if (!scheduledIds.has(activeId) || !scheduledIds.has(overId)) {
    return { kind: 'noop' };
  }

  const orderedIds = reorderWithinScheduled({
    scheduleIds,
    scheduledIds,
    activeId,
    overId,
  });
  if (orderedIds === undefined) return { kind: 'noop' };
  return { kind: 'reorder', orderedIds };
};

// scheduled 同士の入替えを scheduled 部分列の中だけで行い、非 scheduled は元 index に固定したまま再合成する。
// 結果は必ず「非 scheduled 位置固定」を満たし LiveSchedule.reorder の tier 不変条件に適合する(arrayMove を
// 全体へ当てると間に挟まる非 scheduled が 1 つずれてしまうため、scheduled 部分列に限定して適用する)。
const reorderWithinScheduled = (params: {
  readonly scheduleIds: readonly string[];
  readonly scheduledIds: ReadonlySet<string>;
  readonly activeId: string;
  readonly overId: string;
}): readonly string[] | undefined => {
  const { scheduleIds, scheduledIds, activeId, overId } = params;
  const scheduledOrder = scheduleIds.filter((id) => scheduledIds.has(id));
  const from = scheduledOrder.indexOf(activeId);
  const to = scheduledOrder.indexOf(overId);
  if (from < 0 || to < 0) return undefined;
  // arrayMove は非破壊 (slice する)。spread で readonly を writable へ変換する。
  const movedScheduled = arrayMove([...scheduledOrder], from, to);
  // 非 scheduled は元位置を保持し、scheduled 位置だけを movedScheduled の順に埋め直す(reduce で純粋に積む)。
  const rebuilt = scheduleIds.reduce<{
    readonly ids: readonly string[];
    readonly next: number;
  }>(
    (acc, id) => {
      if (!scheduledIds.has(id)) {
        return { ids: [...acc.ids, id], next: acc.next };
      }
      const replacement = movedScheduled[acc.next];
      // scheduled 位置数 = movedScheduled 長のため replacement は必ず存在するが、型確定のため防御する。
      return replacement === undefined
        ? { ids: [...acc.ids, id], next: acc.next + 1 }
        : { ids: [...acc.ids, replacement], next: acc.next + 1 };
    },
    { ids: [], next: 0 },
  );
  return rebuilt.ids;
};
