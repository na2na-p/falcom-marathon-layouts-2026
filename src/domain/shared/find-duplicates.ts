// 配列から重複している値のみを一意に抽出する純関数(集約内の識別子一意性検証で共用)。
// indexOf(=== 比較)で「初出位置と異なる=2 回目以降の出現」を拾い、Set で一意化して返す
// (結果は初出の出現順を保つ)。GameId / PerformerId 等のブランド文字列も === で正しく比較できる。
export const findDuplicates = <T>(values: readonly T[]): readonly T[] => {
  const duplicated = values.filter(
    (value, index) => values.indexOf(value) !== index,
  );
  return [...new Set(duplicated)];
};
