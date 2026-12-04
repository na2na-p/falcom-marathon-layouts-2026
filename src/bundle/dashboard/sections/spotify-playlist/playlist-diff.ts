// base(取得済み)に対する working(編集中)の差分要約。配信オペレーターが「何を確定しようと
// しているか」を確定前に読めるようにするための純関数。
//
// 件数は trackUri の多重集合として数える。Spotify は同一楽曲の重複登録を許すため、集合として
// 扱うと「同じ曲をもう 1 件追加した」変更を取りこぼす。

type PlaylistDiff = {
  readonly added: number;
  readonly removed: number;
  readonly reordered: boolean;
};

const countOf = (uris: readonly string[], uri: string): number =>
  uris.filter((candidate) => candidate === uri).length;

const distinct = (uris: readonly string[]): readonly string[] =>
  uris.filter((uri, index) => uris.indexOf(uri) === index);

// target 側に other 側より多く現れる分の総数(追加件数 / 削除件数)。
const countExcess = (
  target: readonly string[],
  other: readonly string[],
): number =>
  distinct(target).reduce(
    (sum, uri) => sum + Math.max(0, countOf(target, uri) - countOf(other, uri)),
    0,
  );

// 双方に存在する分だけを target の順序で残す。追加・削除を除いた並びを比べることで、
// 「追加しただけ」を並べ替え扱いにしない。
const keepCommon = (
  target: readonly string[],
  other: readonly string[],
): readonly string[] =>
  target.filter(
    (uri, index) => countOf(target.slice(0, index), uri) < countOf(other, uri),
  );

const sameOrder = (
  left: readonly string[],
  right: readonly string[],
): boolean =>
  left.length === right.length &&
  left.every((uri, index) => uri === right[index]);

export const diffPlaylist = (
  baseUris: readonly string[],
  workingUris: readonly string[],
): PlaylistDiff => ({
  added: countExcess(workingUris, baseUris),
  removed: countExcess(baseUris, workingUris),
  reordered: !sameOrder(
    keepCommon(baseUris, workingUris),
    keepCommon(workingUris, baseUris),
  ),
});

export const hasPlaylistChange = (diff: PlaylistDiff): boolean =>
  diff.added > 0 || diff.removed > 0 || diff.reordered;

// 未確定バーに添える要約。変更の種類だけを並べ、曲名は行そのものが示すため含めない。
export const describePlaylistDiff = (diff: PlaylistDiff): string => {
  const parts: readonly string[] = [
    ...(diff.reordered ? ['並べ替えあり'] : []),
    ...(diff.added > 0 ? [`追加 ${diff.added} 件`] : []),
    ...(diff.removed > 0 ? [`削除 ${diff.removed} 件`] : []),
  ];
  return parts.length === 0 ? '変更はありません' : parts.join(' / ');
};
