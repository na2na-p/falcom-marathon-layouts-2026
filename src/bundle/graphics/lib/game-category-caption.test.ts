import { describe, expect, it } from 'vitest';

import { formatCategoryPlatform } from '@/bundle/graphics/lib/game-category-caption';
import type { GameDTO } from '@/domain/game/game';

const createGame = (
  overrides: Partial<GameDTO> & { readonly id: string },
): GameDTO => ({
  id: overrides.id,
  title: overrides.title ?? `Title ${overrides.id}`,
  estimateSeconds: overrides.estimateSeconds ?? 1800,
  defaultPrepSeconds: overrides.defaultPrepSeconds ?? 300,
  performers: overrides.performers ?? [],
  ...(overrides.category !== undefined ? { category: overrides.category } : {}),
  ...(overrides.platform !== undefined ? { platform: overrides.platform } : {}),
});

describe('formatCategoryPlatform', () => {
  it('game が undefined のとき空文字を返す', () => {
    expect(formatCategoryPlatform(undefined)).toBe('');
  });

  it('カテゴリと機種が両方あるときハイフンで連結する', () => {
    expect(
      formatCategoryPlatform(
        createGame({ id: 'g', category: 'Any%', platform: 'PC' }),
      ),
    ).toBe('Any% - PC');
  });

  it('カテゴリのみのときカテゴリだけを返す', () => {
    expect(
      formatCategoryPlatform(createGame({ id: 'g', category: 'Any%' })),
    ).toBe('Any%');
  });

  it('機種のみのとき機種だけを返す', () => {
    expect(formatCategoryPlatform(createGame({ id: 'g', platform: 'PC' }))).toBe(
      'PC',
    );
  });

  it('カテゴリも機種も無いとき空文字を返す', () => {
    expect(formatCategoryPlatform(createGame({ id: 'g' }))).toBe('');
  });
});

