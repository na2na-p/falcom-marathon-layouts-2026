import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  formatElapsed,
  formatWallClockJst,
} from '@/bundle/dashboard/lib/operator-time-display';

describe('formatElapsed', () => {
  it('undefined はプレースホルダ "--:--" を返す', () => {
    expect(formatElapsed(undefined)).toBe('--:--');
  });

  it('1 時間未満は mm:ss 表記', () => {
    expect(formatElapsed(0)).toBe('00:00');
    expect(formatElapsed(65)).toBe('01:05');
    expect(formatElapsed(3599)).toBe('59:59');
  });

  it('1 時間以上は h:mm:ss 表記', () => {
    expect(formatElapsed(3600)).toBe('1:00:00');
    expect(formatElapsed(3725)).toBe('1:02:05');
  });

  it('負値は 0 として扱う', () => {
    expect(formatElapsed(-30)).toBe('00:00');
  });
});

describe('formatWallClockJst', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('undefined/null は "--:--:--" を返す', () => {
    expect(formatWallClockJst(undefined)).toBe('--:--:--');
    expect(formatWallClockJst(null)).toBe('--:--:--');
  });

  it('UTC 保持の ISO を JST 壁時計 HH:mm:ss へ整形する(UTC 04:00 → JST 13:00:00)', () => {
    expect(formatWallClockJst('2026-07-02T04:00:00.000Z')).toBe('13:00:00');
  });

  it('閲覧環境が UTC でも Asia/Tokyo でも同一の JST 壁時計を返す', () => {
    const iso = '2026-07-02T04:00:00.000Z';
    vi.stubEnv('TZ', 'UTC');
    const underUtc = formatWallClockJst(iso);
    vi.stubEnv('TZ', 'Asia/Tokyo');
    const underJst = formatWallClockJst(iso);
    expect(underUtc).toBe('13:00:00');
    expect(underJst).toBe('13:00:00');
    expect(underUtc).toBe(underJst);
  });

  it('日跨ぎ(UTC 15:30 → 翌日 JST 00:30)の時分秒が正しい', () => {
    expect(formatWallClockJst('2026-07-02T15:30:00.000Z')).toBe('00:30:00');
  });

  it('無効な ISO 文字列は "--:--:--" を返す', () => {
    expect(formatWallClockJst('not-iso')).toBe('--:--:--');
  });
});
