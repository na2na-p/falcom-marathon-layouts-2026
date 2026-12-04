import { describe, expect, it } from 'vitest';

import { Game } from '@/domain/game/game';
import { GameCatalog, type GameCatalogDTO } from '@/domain/game/game-catalog';
import { createGameId } from '@/domain/game/game-id';
import { isErr, isOk } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { GameCatalogReplicantRepository } from '@/infrastructure/replicant/game-catalog-replicant-repository';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

// 単一ゲームを内包するカタログ DTO を作る共通ヘルパ。各テストは「読みやすさ」のため必要部分だけ書き、
// build を介して常に妥当な構造で組み立てる(GameDTO 個別の妥当性検証はドメイン層で担保済み)。
const buildCatalogDTO = (gameId: string): GameCatalogDTO => {
  const game = Game.create({
    id: gameId,
    title: 'タイトル',
    estimateSeconds: 60,
    defaultPrepSeconds: 0,
    performers: [
      {
        id: 'p-1',
        displayName: '走者',
        role: 'runner',
      },
    ],
  });
  if (!isOk(game)) throw new Error('テスト前提崩れ: Game.create 失敗');
  const catalog = GameCatalog.create([game.data]);
  if (!isOk(catalog)) throw new Error('テスト前提崩れ: GameCatalog.create 失敗');
  return catalog.data.toSnapshot();
};

describe('GameCatalogReplicantRepository', () => {
  describe('load', () => {
    it('replicant.value=undefined のとき空カタログを返す(未取込状態の安全な復元・防御)', () => {
      const replicant: ReplicantValueStore<GameCatalogDTO> = { value: undefined };
      const repo = new GameCatalogReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.load();

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const gameIdResult = createGameId('x');
      if (!isOk(gameIdResult)) throw new Error('テスト前提崩れ');
      expect(result.data.findById(gameIdResult.data)).toBeUndefined();
    });

    it('replicant.value=妥当な DTO のとき GameCatalog.reconstruct で再構成して返す', () => {
      const dto = buildCatalogDTO('game-1');
      const replicant: ReplicantValueStore<GameCatalogDTO> = { value: dto };
      const repo = new GameCatalogReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.load();

      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      const gameIdResult = createGameId('game-1');
      if (!isOk(gameIdResult)) throw new Error('テスト前提崩れ');
      expect(result.data.findById(gameIdResult.data)).toBeDefined();
    });

    it('DTO が不変条件違反のとき reconstruct の失敗を INTERNAL でラップして伝播する(Run repo と統一)', () => {
      // GameId 空文字は GameId VO 不変条件違反のため reconstruct が VALIDATION で失敗する。
      // 永続化境界の破損相当として INTERNAL でラップし直す(RunReplicantRepository と同方針)。
      const invalidDto: GameCatalogDTO = {
        games: [
          {
            id: '',
            title: 'タイトル',
            estimateSeconds: 60,
            defaultPrepSeconds: 0,
            performers: [
              {
                id: 'p-1',
                displayName: '走者',
                role: 'runner',
              },
            ],
          },
        ],
      };
      const replicant: ReplicantValueStore<GameCatalogDTO> = { value: invalidDto };
      const repo = new GameCatalogReplicantRepository(replicant, NOOP_ERROR_REPORTER);

      const result = repo.load();

      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('INTERNAL');
    });
  });

  describe('save', () => {
    it('aggregate.toSnapshot() を replicant.value に書き込んで成功を返す', () => {
      const replicant: ReplicantValueStore<GameCatalogDTO> = { value: undefined };
      const repo = new GameCatalogReplicantRepository(replicant, NOOP_ERROR_REPORTER);
      const game = Game.create({
        id: 'game-x',
        title: 'タイトル X',
        estimateSeconds: 60,
        defaultPrepSeconds: 0,
        performers: [
          {
            id: 'p-1',
            displayName: '走者',
            role: 'runner',
          },
        ],
      });
      if (!isOk(game)) throw new Error('テスト前提崩れ');
      const catalog = GameCatalog.create([game.data]);
      if (!isOk(catalog)) throw new Error('テスト前提崩れ');

      const result = repo.save(catalog.data);

      expect(isOk(result)).toBe(true);
      expect(replicant.value).toBeDefined();
      expect(replicant.value?.games[0]?.id).toBe('game-x');
    });

    it('replicant.value 代入が例外を投げたとき EXTERNAL でラップする(schema 違反の伝播)', () => {
      // NodeCG の schema 検証は代入時例外として現れるため、Object.defineProperty で setter から throw する
      // mock を組んで境界の挙動を再現する。
      const throwing: ReplicantValueStore<GameCatalogDTO> = Object.defineProperty(
        { value: undefined },
        'value',
        {
          get: () => undefined,
          set: () => {
            throw new Error('schema violation');
          },
        },
      );
      const repo = new GameCatalogReplicantRepository(throwing, NOOP_ERROR_REPORTER);
      const empty = GameCatalog.create([]);
      if (!isOk(empty)) throw new Error('テスト前提崩れ');

      const result = repo.save(empty.data);

      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('EXTERNAL');
    });
  });
});
