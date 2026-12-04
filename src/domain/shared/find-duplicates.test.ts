import { describe, expect, it } from 'vitest';

import { findDuplicates } from '@/domain/shared/find-duplicates';

describe('findDuplicates', () => {
  it('重複が無ければ空配列を返す', () => {
    expect(findDuplicates(['a', 'b', 'c'])).toEqual([]);
  });

  it('空配列は空配列を返す', () => {
    expect(findDuplicates([])).toEqual([]);
  });

  it('重複した値のみを一意に(1 件に集約して)返す', () => {
    expect(findDuplicates(['a', 'b', 'a'])).toEqual(['a']);
  });

  it('3 回以上出現しても 1 件に一意化する', () => {
    expect(findDuplicates(['x', 'x', 'x'])).toEqual(['x']);
  });

  it('複数種類の重複を初出の出現順で返す', () => {
    expect(findDuplicates(['b', 'a', 'b', 'a', 'c'])).toEqual(['b', 'a']);
  });

  it('数値でも重複のみを抽出する', () => {
    expect(findDuplicates([1, 2, 2, 3, 1])).toEqual([2, 1]);
  });
});
