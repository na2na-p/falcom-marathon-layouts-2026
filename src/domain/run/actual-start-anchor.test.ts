import { describe, expect, it } from 'vitest';

import { ActualStartAnchor } from '@/domain/run/actual-start-anchor';
import { isErr, isOk } from '@/domain/shared/result';
import {
  createWallClockTime,
  type WallClockTime,
} from '@/domain/time/wall-clock-time';

// 検証済み WallClockTime をテスト前提として組み立てる。
const at = (iso: string): WallClockTime => {
  const result = createWallClockTime(iso);
  if (!isOk(result)) throw new Error(`テスト前提の時刻生成に失敗: ${iso}`);
  return result.data;
};

describe('ActualStartAnchor', () => {
  describe('create', () => {
    it('実開始時刻が now より過去なら生成できる', () => {
      const result = ActualStartAnchor.create(
        at('2026-06-21T09:00:00Z'),
        at('2026-06-21T10:00:00Z'),
      );
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) return;
      expect(result.data.actualStartTime).toBe('2026-06-21T09:00:00Z');
    });

    it('実開始時刻が now と同一でも生成できる(境界値・未来ではない)', () => {
      const result = ActualStartAnchor.create(
        at('2026-06-21T10:00:00Z'),
        at('2026-06-21T10:00:00Z'),
      );
      expect(isOk(result)).toBe(true);
    });

    it('実開始時刻が now より未来なら VALIDATION エラーを返す(境界値)', () => {
      const result = ActualStartAnchor.create(
        at('2026-06-21T10:00:01Z'),
        at('2026-06-21T10:00:00Z'),
      );
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });

  describe('toSnapshot / reconstruct', () => {
    it('toSnapshot は actualStartTime のみを持つ DTO を返す(gameId は Run 側 single source)', () => {
      const result = ActualStartAnchor.create(
        at('2026-06-21T09:00:00Z'),
        at('2026-06-21T10:00:00Z'),
      );
      if (!isOk(result)) throw new Error('テスト前提の生成に失敗');
      const dto = result.data.toSnapshot();
      expect(dto.actualStartTime).toBe('2026-06-21T09:00:00Z');
      // gameId はキーごと持たない(Run.gameId single source・冗長排除)
      expect('gameId' in dto).toBe(false);
    });

    it('toSnapshot → reconstruct で同値を往復できる', () => {
      const created = ActualStartAnchor.create(
        at('2026-06-21T09:30:00+09:00'),
        at('2026-06-21T10:00:00+09:00'),
      );
      if (!isOk(created)) throw new Error('テスト前提の生成に失敗');
      const restored = ActualStartAnchor.reconstruct(created.data.toSnapshot());
      expect(isOk(restored)).toBe(true);
      if (!isOk(restored)) return;
      expect(restored.data.toSnapshot()).toEqual(created.data.toSnapshot());
    });

    it('reconstruct: 不正な actualStartTime(タイムゾーン無し)は VALIDATION エラーを返す', () => {
      const result = ActualStartAnchor.reconstruct({
        actualStartTime: '2026-06-21T09:00:00',
      });
      expect(isErr(result)).toBe(true);
      if (isErr(result)) expect(result.error.code).toBe('VALIDATION');
    });
  });
});
