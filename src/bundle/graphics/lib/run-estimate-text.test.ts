import { describe, expect, it } from 'vitest';

import { formatEstimate } from '@/bundle/graphics/lib/run-estimate-text';

describe('formatEstimate', () => {
  it('未設定(undefined)/NaN/0 は空文字を返してレイアウトを崩さない(異常系)', () => {
    expect(formatEstimate(undefined)).toBe('');
    expect(formatEstimate(Number.NaN)).toBe('');
    expect(formatEstimate(0)).toBe('');
  });

  it('1h2m3s の EST を 01:02:03 として hh:mm:ss 固定桁で返す', () => {
    expect(formatEstimate(3600 + 2 * 60 + 3)).toBe('01:02:03');
  });
});
