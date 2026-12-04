import { describe, expect, it } from 'vitest';

import { decideTrackDrop } from '@/bundle/dashboard/sections/spotify-playlist/decide-track-drop';
import type { PlaylistDraftRow } from '@/bundle/dashboard/sections/spotify-playlist/playlist-draft';

const row = (rowKey: string, suffix: string): PlaylistDraftRow => ({
  rowKey,
  track: {
    trackUri: `spotify:track:000000000000000000000${suffix}`,
    trackName: `テスト楽曲 ${suffix}`,
    artistNames: ['架空楽団'],
    albumName: '架空アルバム',
  },
});

describe('decideTrackDrop 純関数', () => {
  const rows: readonly PlaylistDraftRow[] = [
    row('b0', '1'),
    row('b1', '2'),
    row('b2', '3'),
  ];

  it('先頭を末尾へ落とすと並べ替え後の行順を返す', () => {
    const result = decideTrackDrop({ rows, activeId: 'b0', overId: 'b2' });
    expect(result.kind).toBe('reorder');
    expect(
      result.kind === 'reorder' ? result.rows.map((r) => r.rowKey) : [],
    ).toEqual(['b1', 'b2', 'b0']);
  });

  it('末尾を先頭へ落とすと並べ替え後の行順を返す', () => {
    const result = decideTrackDrop({ rows, activeId: 'b2', overId: 'b0' });
    expect(
      result.kind === 'reorder' ? result.rows.map((r) => r.rowKey) : [],
    ).toEqual(['b2', 'b0', 'b1']);
  });

  it('ドロップ先が無い(リスト外)なら何もしない', () => {
    expect(decideTrackDrop({ rows, activeId: 'b0', overId: undefined })).toEqual({
      kind: 'noop',
    });
  });

  it('自身の上へ落としたなら何もしない', () => {
    expect(decideTrackDrop({ rows, activeId: 'b1', overId: 'b1' })).toEqual({
      kind: 'noop',
    });
  });

  it('未知のドラッグ元なら何もしない', () => {
    expect(decideTrackDrop({ rows, activeId: 'unknown', overId: 'b1' })).toEqual({
      kind: 'noop',
    });
  });

  it('未知のドロップ先なら何もしない', () => {
    expect(decideTrackDrop({ rows, activeId: 'b1', overId: 'unknown' })).toEqual({
      kind: 'noop',
    });
  });

  it('元の配列を書き換えない(非破壊)', () => {
    decideTrackDrop({ rows, activeId: 'b0', overId: 'b2' });
    expect(rows.map((r) => r.rowKey)).toEqual(['b0', 'b1', 'b2']);
  });
});
