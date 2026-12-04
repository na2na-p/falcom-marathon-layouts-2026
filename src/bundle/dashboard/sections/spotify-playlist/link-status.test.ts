import { describe, expect, it } from 'vitest';

import type { SpotifyLinkDTO } from '@/application/spotify-link-read-contract';
import { evaluateSpotifyLink } from '@/bundle/dashboard/sections/spotify-playlist/link-status';

const NOW_MS = Date.UTC(2026, 0, 1, 0, 0, 0);
const DAY_MS = 24 * 60 * 60 * 1000;

const createLink = (overrides: Partial<SpotifyLinkDTO> = {}): SpotifyLinkDTO => ({
  configured: true,
  connected: true,
  authorizedAt: '2025-07-01T00:00:00.000Z',
  expiresAt: new Date(NOW_MS + 30 * DAY_MS).toISOString(),
  pendingAuth: false,
  lastError: '',
  ...overrides,
});

describe('evaluateSpotifyLink', () => {
  it('Replicant 未取得のときは未設定として扱い操作を許可しない', () => {
    const status = evaluateSpotifyLink({ link: undefined, nowMs: NOW_MS });
    expect(status.configured).toBe(false);
    expect(status.usable).toBe(false);
  });

  it('未設定(configured:false)のときは操作を許可しない', () => {
    const status = evaluateSpotifyLink({
      link: createLink({ configured: false, connected: false }),
      nowMs: NOW_MS,
    });
    expect(status.usable).toBe(false);
  });

  it('接続済みかつ失効前なら操作を許可し残り日数を算出する', () => {
    const status = evaluateSpotifyLink({ link: createLink(), nowMs: NOW_MS });
    expect(status.usable).toBe(true);
    expect(status.expired).toBe(false);
    expect(status.remainingDays).toBe(30);
  });

  it('未接続(connected:false)なら操作を許可しない', () => {
    const status = evaluateSpotifyLink({
      link: createLink({ connected: false }),
      nowMs: NOW_MS,
    });
    expect(status.usable).toBe(false);
  });

  it('失効時刻を過ぎていれば期限切れとして操作を許可しない', () => {
    const status = evaluateSpotifyLink({
      link: createLink({
        expiresAt: new Date(NOW_MS - DAY_MS).toISOString(),
      }),
      nowMs: NOW_MS,
    });
    expect(status.expired).toBe(true);
    expect(status.usable).toBe(false);
    expect(status.remainingDays).toBe(-1);
  });

  it('失効時刻が空文字なら残り日数は不明とし期限切れには倒さない', () => {
    const status = evaluateSpotifyLink({
      link: createLink({ expiresAt: '' }),
      nowMs: NOW_MS,
    });
    expect(status.remainingDays).toBeUndefined();
    expect(status.expired).toBe(false);
    expect(status.usable).toBe(true);
  });

  it('失効時刻が解釈できない文字列なら残り日数は不明とし期限切れには倒さない', () => {
    const status = evaluateSpotifyLink({
      link: createLink({ expiresAt: 'いつか' }),
      nowMs: NOW_MS,
    });
    expect(status.remainingDays).toBeUndefined();
    expect(status.expired).toBe(false);
    expect(status.usable).toBe(true);
  });

  it('承認待ちと直近エラーはそのまま引き渡す', () => {
    const status = evaluateSpotifyLink({
      link: createLink({ pendingAuth: true, lastError: '認可を照合できません' }),
      nowMs: NOW_MS,
    });
    expect(status.pendingAuth).toBe(true);
    expect(status.lastError).toBe('認可を照合できません');
  });
});
