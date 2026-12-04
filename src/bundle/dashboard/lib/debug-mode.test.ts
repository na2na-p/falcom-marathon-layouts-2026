import { afterEach, describe, expect, it, vi } from 'vitest';

import { isDebugMode } from '@/bundle/dashboard/lib/debug-mode';

const checkSearch = (search: string): boolean => {
  window.history.replaceState(null, '', `/${search.startsWith('?') || search === '' ? search : `?${search}`}`);
  return isDebugMode();
};

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('isDebugMode', () => {
  it('?debug=1 のときだけ true を返す', () => {
    expect(checkSearch('?debug=1')).toBe(true);
  });

  it('先頭 ? が無くても URLSearchParams が解釈できる', () => {
    expect(checkSearch('debug=1')).toBe(true);
  });

  it('debug=0 / debug=true などは false (1 リテラルのみ許可)', () => {
    expect(checkSearch('?debug=0')).toBe(false);
    expect(checkSearch('?debug=true')).toBe(false);
  });

  it('debug キーが無いと false', () => {
    expect(checkSearch('?foo=bar')).toBe(false);
  });

  it('空文字 / undefined は false (SSR/非ブラウザ環境の安全側)', () => {
    expect(checkSearch('')).toBe(false);
    vi.stubGlobal('window', undefined);
    expect(isDebugMode()).toBe(false);
  });
});
