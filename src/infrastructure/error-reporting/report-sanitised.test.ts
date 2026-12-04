import { describe, expect, it, vi } from 'vitest';

import { reportSanitised } from '@/infrastructure/error-reporting/report-sanitised';

describe('通知に許可する診断値', () => {
  it.each([
    { cause: { status: 100, code: 'ENOTFOUND' }, suffix: ' status 100: ENOTFOUND' },
    { cause: { response: { status: 599 }, code: 'ERR_CONNECTION' }, suffix: ' status 599: ERR_CONNECTION' },
    { cause: { status: 99, code: 'lowercaseSecret' }, suffix: '' },
    { cause: { status: 600, code: 'X' }, suffix: '' },
    { cause: { status: 200.5, code: `A${'B'.repeat(41)}` }, suffix: '' },
    { cause: { status: '503', code: 'ERR_SECRET=value' }, suffix: '' },
    { cause: { code: `A${'B'.repeat(40)}` }, suffix: `: A${'B'.repeat(40)}` },
    { cause: null, suffix: '' },
  ])('status と code の型・範囲・文法だけを採用する: $suffix', ({ cause, suffix }) => {
    const report = vi.fn<(error: unknown, source: string) => void>();
    reportSanitised({ report }, cause, 'master-catalog-gateway');
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.any(Error), 'master-catalog-gateway');
    const reported = report.mock.calls[0]?.[0];
    expect(reported).toHaveProperty('message', `master-catalog-gateway${suffix}`);
  });

  it('通知先が例外を投げても元の処理へ伝播させない', () => {
    expect(() => {
      reportSanitised({ report: () => { throw new Error('通知失敗'); } }, null, 'spotify-token-load');
    }).not.toThrow();
  });
});
