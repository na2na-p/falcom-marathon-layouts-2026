import { describe, expect, it } from 'vitest';

import {
  describePlaylistDiff,
  diffPlaylist,
  hasPlaylistChange,
} from '@/bundle/dashboard/sections/spotify-playlist/playlist-diff';

const uri = (suffix: string): string =>
  `spotify:track:000000000000000000000${suffix}`;

describe('diffPlaylist', () => {
  it('同じ並びなら変更なしと判定する', () => {
    const diff = diffPlaylist(
      [uri('1'), uri('2'), uri('3')],
      [uri('1'), uri('2'), uri('3')],
    );
    expect(diff).toEqual({ added: 0, removed: 0, reordered: false });
    expect(hasPlaylistChange(diff)).toBe(false);
  });

  it('並びだけが違うなら並べ替えとして判定する', () => {
    const diff = diffPlaylist(
      [uri('1'), uri('2'), uri('3')],
      [uri('3'), uri('1'), uri('2')],
    );
    expect(diff).toEqual({ added: 0, removed: 0, reordered: true });
  });

  it('末尾への追加は並べ替え扱いにしない', () => {
    const diff = diffPlaylist(
      [uri('1'), uri('2')],
      [uri('1'), uri('2'), uri('3')],
    );
    expect(diff).toEqual({ added: 1, removed: 0, reordered: false });
  });

  it('途中の削除は並べ替え扱いにしない', () => {
    const diff = diffPlaylist(
      [uri('1'), uri('2'), uri('3')],
      [uri('1'), uri('3')],
    );
    expect(diff).toEqual({ added: 0, removed: 1, reordered: false });
  });

  it('同一楽曲の重複追加も件数に数える', () => {
    const diff = diffPlaylist([uri('1')], [uri('1'), uri('1')]);
    expect(diff).toEqual({ added: 1, removed: 0, reordered: false });
  });

  it('追加と削除と並べ替えが混在する場合をすべて数える', () => {
    const diff = diffPlaylist(
      [uri('1'), uri('2'), uri('3')],
      [uri('3'), uri('1'), uri('4')],
    );
    expect(diff).toEqual({ added: 1, removed: 1, reordered: true });
    expect(hasPlaylistChange(diff)).toBe(true);
  });
});

describe('describePlaylistDiff', () => {
  it('変更の種類だけを並べて要約する', () => {
    expect(
      describePlaylistDiff({ added: 2, removed: 1, reordered: true }),
    ).toBe('並べ替えあり / 追加 2 件 / 削除 1 件');
  });

  it('追加だけなら追加件数のみを述べる', () => {
    expect(describePlaylistDiff({ added: 1, removed: 0, reordered: false })).toBe(
      '追加 1 件',
    );
  });

  it('変更がなければ変更なしと述べる', () => {
    expect(describePlaylistDiff({ added: 0, removed: 0, reordered: false })).toBe(
      '変更はありません',
    );
  });
});
