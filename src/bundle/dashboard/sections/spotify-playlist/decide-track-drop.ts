import { arrayMove } from '@dnd-kit/sortable';

import type { PlaylistDraftRow } from '@/bundle/dashboard/sections/spotify-playlist/playlist-draft';

// drag end の結果として「何が起こるべきか」を表す純粋な値(進行パネル decide-schedule-drop と同流儀)。
// reorder: 編集中の並びが変わる / noop: 同位置・リスト外・未知 id など副作用を起こさないケース。
type TrackDropDecision =
  | { readonly kind: 'reorder'; readonly rows: readonly PlaylistDraftRow[] }
  | { readonly kind: 'noop' };

// dnd-kit / React から切り離した並べ替えの決定(単体テストの第一級対象)。
// rows: 現在の編集中の並び / activeId: ドラッグ元 rowKey / overId: ドロップ先 rowKey(リスト外は undefined)。
export const decideTrackDrop = (params: {
  readonly rows: readonly PlaylistDraftRow[];
  readonly activeId: string;
  readonly overId: string | undefined;
}): TrackDropDecision => {
  const { rows, activeId, overId } = params;
  if (overId === undefined) return { kind: 'noop' };
  if (activeId === overId) return { kind: 'noop' };

  const from = rows.findIndex((row) => row.rowKey === activeId);
  const to = rows.findIndex((row) => row.rowKey === overId);
  if (from < 0 || to < 0) return { kind: 'noop' };

  // arrayMove は非破壊(内部で slice する)。spread で readonly を writable へ変換して渡す。
  return { kind: 'reorder', rows: arrayMove([...rows], from, to) };
};
