import { describe, expect, it } from 'vitest';

import { resolveGame, selectCurrent, selectNextScheduled } from '@/bundle/graphics/lib/run-screen-game-selection';
import type { GameDTO } from '@/domain/game/game';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';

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

const createEntry = (
  overrides: Partial<ProgressEntryDTO> & { readonly gameId: string },
): ProgressEntryDTO => ({
  gameId: overrides.gameId,
  status: overrides.status ?? 'scheduled',
});

describe('resolveGame', () => {
  const catalog: GameCatalogDTO = {
    games: [createGame({ id: 'g1' }), createGame({ id: 'g2' })],
  };

  it('id が一致する Game を返す', () => {
    expect(resolveGame(catalog, 'g2')?.id).toBe('g2');
  });

  it('catalog が undefined のとき undefined を返す', () => {
    expect(resolveGame(undefined, 'g1')).toBeUndefined();
  });

  it('id が catalog に存在しないとき undefined を返す', () => {
    expect(resolveGame(catalog, 'missing')).toBeUndefined();
  });
});

describe('selectCurrent', () => {
  const catalog: GameCatalogDTO = {
    games: [createGame({ id: 'g-current' }), createGame({ id: 'g-next' })],
  };

  it('最初の current エントリと解決済み Game を返す', () => {
    const schedule: LiveScheduleDTO = {
      entries: [
        createEntry({ gameId: 'g-past', status: 'scheduled' }),
        createEntry({ gameId: 'g-current', status: 'current' }),
        createEntry({ gameId: 'g-next', status: 'scheduled' }),
      ],
    };
    const result = selectCurrent(schedule, catalog);
    expect(result?.entry.gameId).toBe('g-current');
    expect(result?.game?.id).toBe('g-current');
  });

  it('closing エントリも current 同等に選択する', () => {
    const schedule: LiveScheduleDTO = {
      entries: [createEntry({ gameId: 'g-current', status: 'closing' })],
    };
    expect(selectCurrent(schedule, catalog)?.entry.gameId).toBe('g-current');
  });

  it('closing と current が併存するときは配列順に依らず current を優先する', () => {
    // ハンドオフ過渡: 前枠の closing が配列先頭・新枠の current が後方に併存しうる。
    // 配列順の先頭を採ると古い closing を掴むため、current 不在時のみ closing を採る選択を固定する。
    const schedule: LiveScheduleDTO = {
      entries: [
        createEntry({ gameId: 'g-old', status: 'closing' }),
        createEntry({ gameId: 'g-current', status: 'current' }),
      ],
    };
    expect(selectCurrent(schedule, catalog)?.entry.gameId).toBe('g-current');
  });

  it('schedule が undefined のとき undefined を返す', () => {
    expect(selectCurrent(undefined, catalog)).toBeUndefined();
  });

  it('current/closing が存在しないとき undefined を返す', () => {
    const schedule: LiveScheduleDTO = {
      entries: [createEntry({ gameId: 'g-next', status: 'scheduled' })],
    };
    expect(selectCurrent(schedule, catalog)).toBeUndefined();
  });

  it('current の Game が catalog に無いとき game=undefined で entry を返す', () => {
    const schedule: LiveScheduleDTO = {
      entries: [createEntry({ gameId: 'g-unknown', status: 'current' })],
    };
    const result = selectCurrent(schedule, catalog);
    expect(result?.entry.gameId).toBe('g-unknown');
    expect(result?.game).toBeUndefined();
  });
});

describe('selectNextScheduled', () => {
  it('current の直後にある最初の scheduled エントリを返す', () => {
    const schedule: LiveScheduleDTO = {
      entries: [
        createEntry({ gameId: 'g-past', status: 'scheduled' }),
        createEntry({ gameId: 'g-current', status: 'current' }),
        createEntry({ gameId: 'g-next', status: 'scheduled' }),
        createEntry({ gameId: 'g-later', status: 'scheduled' }),
      ],
    };
    expect(selectNextScheduled(schedule)).toMatchObject({ gameId: 'g-next' });
  });

  it('current の後の非 scheduled エントリは飛ばして scheduled を返す', () => {
    const schedule: LiveScheduleDTO = {
      entries: [
        createEntry({ gameId: 'g-current', status: 'current' }),
        createEntry({ gameId: 'g-closing', status: 'closing' }),
        createEntry({ gameId: 'g-next', status: 'scheduled' }),
      ],
    };
    expect(selectNextScheduled(schedule)).toMatchObject({ gameId: 'g-next' });
  });

  it('closing より後に current があれば current 後の scheduled を優先する', () => {
    const schedule: LiveScheduleDTO = {
      entries: [
        createEntry({ gameId: 'g-old', status: 'closing' }),
        createEntry({ gameId: 'g-wrong', status: 'scheduled' }),
        createEntry({ gameId: 'g-current', status: 'current' }),
        createEntry({ gameId: 'g-next', status: 'scheduled' }),
      ],
    };
    expect(selectNextScheduled(schedule)).toMatchObject({ gameId: 'g-next' });
  });

  it('current が無ければ closing 後の scheduled へフォールバックする', () => {
    const schedule: LiveScheduleDTO = {
      entries: [
        createEntry({ gameId: 'g-closing', status: 'closing' }),
        createEntry({ gameId: 'g-next', status: 'scheduled' }),
      ],
    };
    expect(selectNextScheduled(schedule)).toMatchObject({ gameId: 'g-next' });
  });

  it('current が存在しないとき undefined を返す', () => {
    const schedule: LiveScheduleDTO = {
      entries: [createEntry({ gameId: 'g-next', status: 'scheduled' })],
    };
    expect(selectNextScheduled(schedule)).toBeUndefined();
  });

  it('current の後に scheduled が無いときエンディングを返す', () => {
    const schedule: LiveScheduleDTO = {
      entries: [createEntry({ gameId: 'g-current', status: 'current' })],
    };
    expect(selectNextScheduled(schedule)).toBe('エンディング');
  });

  it('closing の後に予定が無いときエンディングを返す', () => {
    const schedule: LiveScheduleDTO = {
      entries: [createEntry({ gameId: 'g-current', status: 'closing' })],
    };
    expect(selectNextScheduled(schedule)).toBe('エンディング');
  });
});

