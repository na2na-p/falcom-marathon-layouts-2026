import { describe, expect, it } from 'vitest';

import type { CreateGameParams, GameDTO } from '@/domain/game/game';
import { Game } from '@/domain/game/game';
import type { Performer } from '@/domain/performer/performer';
import { isErr, isOk } from '@/domain/shared/result';

// 走者1人を含む最小の有効パラメータ。各テストで一部を上書きして不変条件を検証する。
const validParams = (
  overrides: Partial<CreateGameParams> = {},
): CreateGameParams => ({
  id: 'game-001',
  title: 'Sifu',
  category: 'NG+',
  platform: 'PC',
  estimateSeconds: 25 * 60,
  defaultPrepSeconds: 9 * 60 + 1,
  performers: [
    { id: 'performer-1', displayName: 'DummyA', role: 'runner' },
  ],
  ...overrides,
});

describe('Game', () => {
  describe('create', () => {
    it('有効なパラメータから Game を生成し toSnapshot で属性を取り出せる', () => {
      const result = Game.create(validParams());
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const dto = result.data.toSnapshot();
      expect(dto.id).toBe('game-001');
      expect(dto.title).toBe('Sifu');
      expect(dto.category).toBe('NG+');
      expect(dto.platform).toBe('PC');
      expect(dto.estimateSeconds).toBe(25 * 60);
      expect(dto.defaultPrepSeconds).toBe(9 * 60 + 1);
      expect(dto.performers).toHaveLength(1);
    });

    it('負の既定準備時間(前倒し)を保持できる', () => {
      const result = Game.create(
        validParams({ defaultPrepSeconds: -(26 * 60 + 21) }),
      );
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toSnapshot().defaultPrepSeconds).toBe(
        -(26 * 60 + 21),
      );
    });

    it('カテゴリ/機種が未指定なら DTO で該当キーを省略する', () => {
      // exactOptionalPropertyTypes 下では undefined 代入でなくキー省略で「未指定」を表す。
      const result = Game.create({
        id: 'game-001',
        title: 'PreShow',
        estimateSeconds: 30 * 60,
        defaultPrepSeconds: 0,
        performers: [{ id: 'performer-1', displayName: 'A', role: 'runner' }],
      });
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const dto = result.data.toSnapshot();
      expect(dto.category).toBeUndefined();
      expect(dto.platform).toBeUndefined();
    });

    it('予定時間が 0 以下の場合は VALIDATION エラーを返す(正の不変条件)', () => {
      const result = Game.create(validParams({ estimateSeconds: 0 }));
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('走者が1人もいない場合は VALIDATION エラーを返す', () => {
      const result = Game.create(
        validParams({
          performers: [
            { id: 'performer-1', displayName: 'だみこめ', role: 'commentator' },
          ],
        }),
      );
      expect(isErr(result)).toBe(true);
      if (isErr(result)) {
        expect(result.error.code).toBe('VALIDATION');
        expect(result.error.message).toContain('走者');
      }
    });

    it('PerformerId が集約内で重複する場合は VALIDATION エラーを返す', () => {
      const result = Game.create(
        validParams({
          performers: [
            { id: 'performer-dup', displayName: 'A', role: 'runner' },
            { id: 'performer-dup', displayName: 'B', role: 'runner' },
          ],
        }),
      );
      expect(isErr(result)).toBe(true);
      if (isErr(result)) {
        expect(result.error.code).toBe('VALIDATION');
        expect(result.error.message).toContain('performer-dup');
      }
    });

    it('複数の不変条件違反を1つのエラーに集約して返す', () => {
      const result = Game.create(
        validParams({ estimateSeconds: 0, performers: [] }),
      );
      expect(isErr(result)).toBe(true);
      if (isErr(result)) {
        // 予定時間(正)と走者1人以上の双方の違反が含まれる。
        expect(result.error.message).toContain('走者');
        expect(result.error.message).toContain('0 より大きい');
      }
    });
  });

  describe('aspectRatio', () => {
    it('aspectRatio 未指定なら既定 "16:9" を保持して toSnapshot にも出力する', () => {
      const result = Game.create(validParams());
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toSnapshot().aspectRatio).toBe('16:9');
    });

    it('"4:3" を指定するとそのまま保持・出力する(レトロ筐体用)', () => {
      const result = Game.create(validParams({ aspectRatio: '4:3' }));
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.toSnapshot().aspectRatio).toBe('4:3');
    });

    it('列挙外の aspectRatio(例: "3:2")は VALIDATION エラーで弾く', () => {
      const result = Game.create(validParams({ aspectRatio: '3:2' }));
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });

    it('toSnapshot→reconstruct で aspectRatio が往復する("4:3" でも崩れない)', () => {
      const created = Game.create(validParams({ aspectRatio: '4:3' }));
      expect(isOk(created)).toBe(true);
      if (!isOk(created)) return;
      const snapshot = created.data.toSnapshot();
      const restored = Game.reconstruct(snapshot);
      expect(isOk(restored)).toBe(true);
      if (!isOk(restored)) return;
      expect(restored.data.toSnapshot().aspectRatio).toBe('4:3');
      expect(restored.data.toSnapshot()).toEqual(snapshot);
    });
  });

  describe('reconstruct(DTO 往復)', () => {
    it('toSnapshot で得た DTO から同値の Game を復元できる', () => {
      const created = Game.create(
        validParams({
          performers: [
            {
              id: 'performer-1',
              displayName: 'DummyA',
              role: 'runner',
              x: 'dummyx',
              streamingChannel: 'dummyx_ch',
            },
            { id: 'performer-2', displayName: 'だみこめ', role: 'commentator' },
          ],
        }),
      );
      expect(isOk(created)).toBe(true);
      if (!isOk(created)) return;
      const snapshot = created.data.toSnapshot();

      const restored = Game.reconstruct(snapshot);
      expect(isOk(restored)).toBe(true);
      if (!isOk(restored)) return;
      expect(restored.data.toSnapshot()).toEqual(snapshot);
    });

    it('不変条件を満たさない DTO は復元できず VALIDATION エラーを返す', () => {
      const corrupt: GameDTO = {
        id: 'game-001',
        title: 'Sifu',
        estimateSeconds: 0,
        defaultPrepSeconds: 0,
        performers: [],
      };
      const restored = Game.reconstruct(corrupt);
      expect(isErr(restored)).toBe(true);
      if (isErr(restored)) expect(restored.error.code).toBe('VALIDATION');
    });
  });
});

describe('Performer', () => {
  // Game 集約経由でのみ Performer を取得する(集約外生成禁止)。
  const firstPerformer = (
    params: CreateGameParams = validParams(),
  ): Performer | undefined => {
    const result = Game.create(params);
    if (!isOk(result)) throw new Error('テスト前提の Game 生成に失敗');
    return result.data.runners[0];
  };

  describe('toSnapshot', () => {
    it('任意項目(x/streamingChannel)が未指定ならキーを省略する', () => {
      const performer = firstPerformer();
      expect(performer).toBeDefined();
      if (!performer) return;
      const dto = performer.toSnapshot();
      expect(dto.x).toBeUndefined();
      expect(dto.streamingChannel).toBeUndefined();
      expect(dto.role).toBe('runner');
    });
  });
});

it('走者の識別子を出演順で返し、解説者を計測対象から除く', () => {
  const result = Game.create(validParams({ performers: [
    { id: 'p-2', displayName: '走者B', role: 'runner' },
    { id: 'p-c', displayName: '解説枠', role: 'commentator' },
    { id: 'p-1', displayName: '走者A', role: 'runner' },
  ] }));
  if (!isOk(result)) throw new Error('ゲームの生成に失敗');
  expect(result.data.runnerIds()).toEqual(['p-2', 'p-1']);
});
