import { describe, expect, it } from 'vitest';

import { formatElapsedHms } from '@/bundle/graphics/lib/run-timer-text';

describe('formatElapsedHms', () => {
  it('未取得(undefined)時は 00:00:00 を返してレイアウトを崩さない(待ち状態)', () => {
    expect(formatElapsedHms(undefined)).toBe('00:00:00');
  });

  it('0 秒は 00:00:00 を返す', () => {
    expect(formatElapsedHms(0)).toBe('00:00:00');
  });

  it('時/分/秒の境界を跨いで桁繰り上げを行う(1h23m45s)', () => {
    expect(formatElapsedHms(3600 + 23 * 60 + 45)).toBe('01:23:45');
  });

  it('1分未満は 00:00:ss として 2 桁ゼロ詰めで返す', () => {
    expect(formatElapsedHms(7)).toBe('00:00:07');
  });

  it('小数秒は切り捨てて整数秒として扱う(timerDisplay は整数秒前提だが防御的に処理)', () => {
    expect(formatElapsedHms(59.9)).toBe('00:00:59');
  });

  it('負値は 00:00:00 に倒す(防御)', () => {
    expect(formatElapsedHms(-10)).toBe('00:00:00');
  });

  it('NaN/Infinity は 00:00:00 に倒す(防御)', () => {
    expect(formatElapsedHms(Number.NaN)).toBe('00:00:00');
    expect(formatElapsedHms(Number.POSITIVE_INFINITY)).toBe('00:00:00');
  });
});

