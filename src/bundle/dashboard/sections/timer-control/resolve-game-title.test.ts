import { describe, expect, it } from 'vitest';

import { resolveGameTitle } from '@/bundle/dashboard/sections/timer-control/resolve-game-title';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';

const catalog: GameCatalogDTO = {
  games: [
    {
      id: 'g-7',
      title: 'タイトル A',
      estimateSeconds: 1800,
      defaultPrepSeconds: 300,
      performers: [],
    },
  ],
};

describe('resolveGameTitle', () => {
  it('gameId が空文字なら (対象ゲーム未設定) を返す', () => {
    expect(resolveGameTitle(catalog, '')).toBe('(対象ゲーム未設定)');
  });

  it('catalog 未取込時は内部 ID を含めず (カタログ未取込) を返す', () => {
    const title = resolveGameTitle(undefined, 'game-87a42cdd');
    expect(title).toBe('(カタログ未取込)');
    expect(title).not.toContain('game-');
  });

  it('catalog から該当 gameId の title を引いて返す', () => {
    expect(resolveGameTitle(catalog, 'g-7')).toBe('タイトル A');
  });

  it('catalog にカテゴリがあるとタイトルとカテゴリを返す', () => {
    const catalogWithCategory = {
      ...catalog,
      games: catalog.games.map((game) => ({ ...game, category: 'Any% Total Easy' })),
    };
    expect(resolveGameTitle(catalogWithCategory, 'g-7'))
      .toBe('タイトル A - Any% Total Easy');
  });

  it('catalog に該当ゲーム ID が居ないときは内部 ID を含めず (カタログに該当ゲームがありません) を返す', () => {
    const title = resolveGameTitle(catalog, 'game-87a42cdd');
    expect(title).toBe('(カタログに該当ゲームがありません)');
    expect(title).not.toContain('game-');
  });
});
