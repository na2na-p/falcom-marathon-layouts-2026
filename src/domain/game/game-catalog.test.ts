import { describe, expect, it } from 'vitest';

import type { CreateGameParams, GameDTO } from '@/domain/game/game';
import { Game } from '@/domain/game/game';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import { GameCatalog } from '@/domain/game/game-catalog';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, isOk } from '@/domain/shared/result';

// 走者1人を含む最小の有効 Game を生成する。id とタイトル等を上書きして集合を組み立てる。
const makeGame = (
  id: string,
  overrides: Partial<CreateGameParams> = {},
): Game => {
  const result = Game.create({
    id,
    title: `Game ${id}`,
    estimateSeconds: 20 * 60,
    defaultPrepSeconds: 60,
    performers: [{ id: `${id}-p1`, displayName: 'Runner', role: 'runner' }],
    ...overrides,
  });
  if (!isOk(result)) throw new Error('テスト前提の Game 生成に失敗');
  return result.data;
};

// Result を剥がして本体を取り出す(前提失敗はテストを即停止させる)。
const unwrap = (result: Result<GameCatalog, AppError>): GameCatalog => {
  if (!isOk(result)) throw new Error('テスト前提の GameCatalog 生成に失敗');
  return result.data;
};

// 順序非保持のため、件数や集合の一致は id でソートして比較する。
const sortById = (games: readonly GameDTO[]): readonly GameDTO[] =>
  [...games].toSorted((a, b) => a.id.localeCompare(b.id));

describe('GameCatalog', () => {
  describe('create', () => {
    it('有効な Game 群から生成し toSnapshot で全件を取り出せる', () => {
      const catalog = unwrap(
        GameCatalog.create([makeGame('g1'), makeGame('g2')]),
      );
      expect(sortById(catalog.toSnapshot().games).map((g) => g.id)).toEqual([
        'g1',
        'g2',
      ]);
    });

    it('空配列から空のカタログを生成できる', () => {
      const catalog = unwrap(GameCatalog.create([]));
      expect(catalog.toSnapshot().games).toHaveLength(0);
    });

    it('GameId が重複する場合は VALIDATION エラーを返す', () => {
      const result = GameCatalog.create([makeGame('dup'), makeGame('dup')]);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) {
        expect(result.error.code).toBe('VALIDATION');
        expect(result.error.message).toContain('dup');
      }
    });
  });

  describe('reconstruct(DTO 往復)', () => {
    it('toSnapshot で得た DTO から同値のカタログを復元できる', () => {
      const catalog = unwrap(
        GameCatalog.create([makeGame('g1'), makeGame('g2')]),
      );
      const snapshot = catalog.toSnapshot();

      const restored = unwrap(GameCatalog.reconstruct(snapshot));
      expect(sortById(restored.toSnapshot().games)).toEqual(
        sortById(snapshot.games),
      );
    });

    it('不変条件を満たさない GameDTO を含む場合は VALIDATION エラーを返す', () => {
      const corrupt: GameCatalogDTO = {
        games: [
          {
            id: 'g1',
            title: 'Broken',
            estimateSeconds: 0,
            defaultPrepSeconds: 0,
            performers: [],
          },
        ],
      };
      const result = GameCatalog.reconstruct(corrupt);
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('GameId が重複する DTO は VALIDATION エラーを返す', () => {
      const base = unwrap(GameCatalog.create([makeGame('g1')])).toSnapshot();
      const first = base.games[0];
      expect(first).toBeDefined();
      if (!first) return;
      const result = GameCatalog.reconstruct({ games: [first, first] });
      expect(isErr(result)).toBe(true);
      if (isErr(result)) {
        expect(result.error.code).toBe('VALIDATION');
        expect(result.error.message).toContain('g1');
      }
    });
  });

  describe('mergeDelta', () => {
    it('既知の GameId は更新し、未知の GameId は追加した新カタログを返す', () => {
      const catalog = unwrap(
        GameCatalog.create([makeGame('g1', { title: '旧タイトル' }), makeGame('g2')]),
      );
      const updatedG1 = makeGame('g1', { title: '新タイトル' });
      const g3 = makeGame('g3');

      const merged = catalog.mergeDelta([updatedG1, g3]);
      expect(merged.findById(updatedG1.id)?.toSnapshot().title).toBe('新タイトル');
      expect(merged.findById(g3.id)).toBeDefined();
      expect(merged.toSnapshot().games).toHaveLength(3);
    });

    it('差分取込後も元のカタログは変化しない(不変)', () => {
      const catalog = unwrap(
        GameCatalog.create([makeGame('g1', { title: '旧タイトル' })]),
      );
      const updatedG1 = makeGame('g1', { title: '新タイトル' });

      catalog.mergeDelta([updatedG1, makeGame('g2')]);
      expect(catalog.toSnapshot().games).toHaveLength(1);
      expect(catalog.findById(updatedG1.id)?.toSnapshot().title).toBe(
        '旧タイトル',
      );
    });

    it('同一差分内に重複 GameId があれば後勝ちで解消する', () => {
      const catalog = unwrap(GameCatalog.create([]));
      const merged = catalog.mergeDelta([
        makeGame('g1', { title: '先' }),
        makeGame('g1', { title: '後' }),
      ]);
      expect(merged.toSnapshot().games).toHaveLength(1);
      expect(merged.findById(makeGame('g1').id)?.toSnapshot().title).toBe('後');
    });
  });

  describe('replaceAll', () => {
    it('渡された Game 群で全置換した新カタログを返す(既存は破棄)', () => {
      const catalog = unwrap(GameCatalog.create([makeGame('g1')]));
      const replaced = catalog.replaceAll([makeGame('g2'), makeGame('g3')]);

      expect(replaced.findById(makeGame('g1').id)).toBeUndefined();
      expect(sortById(replaced.toSnapshot().games).map((g) => g.id)).toEqual([
        'g2',
        'g3',
      ]);
    });

    it('全置換後も元のカタログは変化しない(不変)', () => {
      const catalog = unwrap(GameCatalog.create([makeGame('g1')]));
      catalog.replaceAll([makeGame('g2')]);
      expect(catalog.toSnapshot().games.map((g) => g.id)).toEqual(['g1']);
    });

    it('重複 GameId は後勝ちで解消する', () => {
      const catalog = unwrap(GameCatalog.create([]));
      const replaced = catalog.replaceAll([
        makeGame('g1', { title: '先' }),
        makeGame('g1', { title: '後' }),
      ]);
      expect(replaced.toSnapshot().games).toHaveLength(1);
      expect(replaced.findById(makeGame('g1').id)?.toSnapshot().title).toBe(
        '後',
      );
    });
  });

  describe('findById', () => {
    it('存在する GameId に対応する Game を返す', () => {
      const g1 = makeGame('g1');
      const catalog = unwrap(GameCatalog.create([g1, makeGame('g2')]));
      expect(catalog.findById(g1.id)?.toSnapshot().id).toBe('g1');
    });

    it('存在しない GameId には undefined を返す', () => {
      const catalog = unwrap(GameCatalog.create([makeGame('g1')]));
      expect(catalog.findById(makeGame('absent').id)).toBeUndefined();
    });
  });

});
