import type { SpotifyPlaylistViewDTO, SpotifyTrackDTO } from '@/application/spotify-playlist-contract';

// プレイリスト編集の状態遷移(すべて純関数・React に依存しない)。
// base = 取得済みの確定状態 / working = 編集中の並び。確定(commit)と破棄の明示操作だけが
// 両者を一致させる。反映の失敗(競合・途中失敗)では base のみ差し替え working は保持する
// ため、遷移を「base だけ更新」と「両方更新」に分けて公開する。

// 一覧 1 行の識別子付き表現。Spotify は同一楽曲の重複登録を許すため trackUri は一意にならず、
// dnd-kit の sortable id / React key には採番した rowKey を使う。
export type PlaylistDraftRow = {
  readonly rowKey: string;
  readonly track: SpotifyTrackDTO;
};

export type PlaylistDraft = {
  readonly base: SpotifyPlaylistViewDTO | null;
  readonly working: readonly PlaylistDraftRow[];
  // 追加行の rowKey 採番カウンタ。base 由来の `b` 接頭辞と衝突しない `a` 接頭辞で振る。
  readonly addSeq: number;
};

export const emptyDraft: PlaylistDraft = {
  base: null,
  working: [],
  addSeq: 0,
};

const toRows = (
  items: readonly SpotifyTrackDTO[],
): readonly PlaylistDraftRow[] =>
  items.map((track, index) => ({ rowKey: `b${index}`, track }));

// 一覧の読込。base と working を同一内容で揃える(編集の起点)。
export const loadBase = (
  draft: PlaylistDraft,
  view: SpotifyPlaylistViewDTO,
): PlaylistDraft => ({
  base: view,
  working: toRows(view.items),
  addSeq: draft.addSeq,
});

// base のみ差し替える(競合・途中失敗時)。working は利用者の編集内容なので触らない。
export const replaceBase = (
  draft: PlaylistDraft,
  view: SpotifyPlaylistViewDTO,
): PlaylistDraft => ({ ...draft, base: view });

// 破棄。working を base のコピーへ戻す(明示操作のみで呼ぶ)。
export const discardWorking = (draft: PlaylistDraft): PlaylistDraft => {
  if (draft.base === null) return draft;
  return { ...draft, working: toRows(draft.base.items) };
};

export const removeRow = (
  draft: PlaylistDraft,
  rowKey: string,
): PlaylistDraft => ({
  ...draft,
  working: draft.working.filter((row) => row.rowKey !== rowKey),
});

export const appendTrack = (
  draft: PlaylistDraft,
  track: SpotifyTrackDTO,
): PlaylistDraft => ({
  ...draft,
  working: [...draft.working, { rowKey: `a${draft.addSeq}`, track }],
  addSeq: draft.addSeq + 1,
});

export const reorderWorking = (
  draft: PlaylistDraft,
  rows: readonly PlaylistDraftRow[],
): PlaylistDraft => ({ ...draft, working: rows });

export const trackUrisOf = (
  rows: readonly PlaylistDraftRow[],
): readonly string[] => rows.map((row) => row.track.trackUri);
