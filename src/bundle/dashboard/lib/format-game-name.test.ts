import { describe, expect, it } from 'vitest';

import { formatGameName } from '@/bundle/dashboard/lib/format-game-name';

describe('formatGameName', () => {
  it('カテゴリをタイトルに付ける', () => {
    expect(formatGameName('イース・オリジン', 'Yunica Patch 1.0'))
      .toBe('イース・オリジン - Yunica Patch 1.0');
  });

  it('空または空白だけのカテゴリではタイトルだけを返す', () => {
    expect(formatGameName('イース・オリジン', undefined)).toBe('イース・オリジン');
    expect(formatGameName('イース・オリジン', '  ')).toBe('イース・オリジン');
  });

  it('カテゴリの前後の空白を除いて表示する', () => {
    expect(formatGameName('イース・オリジン', ' Any% Total Easy '))
      .toBe('イース・オリジン - Any% Total Easy');
  });
});
