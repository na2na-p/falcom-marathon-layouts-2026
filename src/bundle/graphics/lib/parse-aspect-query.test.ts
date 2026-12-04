import { describe, expect, it } from 'vitest';

import { parseAspectOverride } from '@/bundle/graphics/lib/parse-aspect-query';

describe('parseAspectOverride', () => {
  it('?aspect=4:3 を手動 override "4:3" に解決する', () => {
    expect(parseAspectOverride('?aspect=4:3')).toBe('4:3');
  });

  it('?aspect=16:9 を手動 override "16:9" に解決する', () => {
    expect(parseAspectOverride('?aspect=16:9')).toBe('16:9');
  });

  it('クエリ未指定(空文字)は override なし(undefined)を返す(catalog.aspectRatio に委ねる)', () => {
    expect(parseAspectOverride('')).toBeUndefined();
  });

  it('別キーのみのクエリ(?other=x)は override なし(undefined)を返す', () => {
    expect(parseAspectOverride('?other=x')).toBeUndefined();
  });

  it('21:9 と8:5も手動 override として解決する', () => {
    expect(parseAspectOverride('?aspect=21:9')).toBe('21:9');
    expect(parseAspectOverride('?aspect=8:5')).toBe('8:5');
  });

  it('aspect 空文字(?aspect=)も override として扱わず undefined を返す', () => {
    expect(parseAspectOverride('?aspect=')).toBeUndefined();
  });

  it('複数 query で aspect が混ざっても aspect 値のみを解決する', () => {
    expect(parseAspectOverride('?foo=bar&aspect=4:3&baz=qux')).toBe('4:3');
  });

  it.each([
    '?aspect=3:2',
    '?aspect=invalid',
    '?aspect',
    '?aspect=+',
    '?aspect=%204:3',
    '?aspect=4:3%20',
    '?aspect=%094:3%0A',
    '?aspect=4%EF%BC%9A3',
    '?aspect=FOUR:THREE',
    '?aspect=four:three',
    '?ASPECT=4:3',
    '?Aspect=4:3',
  ])('未対応値や表記を補正せず override なしとして扱う: %s', (search) => {
    const result = parseAspectOverride(search);

    expect(result).toBeUndefined();
  });

  it.each([
    ['?aspect=4%3A3', '4:3'],
    ['?aspect=4%3a3', '4:3'],
    ['?aspect=4:3&aspect=16:9', '4:3'],
  ])('URL デコード後の最初の値を採用する: %s', (search, expected) => {
    const result = parseAspectOverride(search);

    expect(result).toBe(expected);
  });

  it('先頭の aspect が不正なら後続の有効な値には切り替えない', () => {
    const result = parseAspectOverride('?aspect=invalid&aspect=4:3');

    expect(result).toBeUndefined();
  });
});
