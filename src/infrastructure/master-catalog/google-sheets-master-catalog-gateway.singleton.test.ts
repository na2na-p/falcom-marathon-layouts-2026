// 読み取り元を作るたびに認証セッションや HTTP keep-alive socket が増えないようにする。
import { describe, expect, it, vi } from 'vitest';

// vi.hoisted は spy を vi.mock factory より前に評価するための機構(vitest 公式パターン)。
// 直接 spy を const で宣言すると vi.mock の factory 評価時に未初期化となるため必要。
const { googleAuthCtorSpy, sheetsFactorySpy } = vi.hoisted(() => ({
  googleAuthCtorSpy: vi.fn(),
  sheetsFactorySpy: vi.fn(() => ({
    spreadsheets: {
      get: vi.fn(),
      values: { get: vi.fn() },
    },
  })),
}));

vi.mock('@googleapis/sheets', () => ({
  auth: {
    // spy 自身を constructor として使う。`new auth.GoogleAuth(opts)` の生成回数を計測できる。
    GoogleAuth: googleAuthCtorSpy,
  },
  sheets: sheetsFactorySpy,
}));

describe('読み取りクライアントの認証セッションと API クライアントの再利用', () => {
  it('同一 config で 2 回呼んでも new auth.GoogleAuth と sheets() の生成はそれぞれ 1 回に抑えられる', async () => {
    vi.resetModules();
    const { createSheetsValuesReader } = await import('@/infrastructure/master-catalog/google-sheets-master-catalog-gateway');
    const config = { spreadsheetId: 'sheet-1' };
    createSheetsValuesReader(config);
    createSheetsValuesReader(config);

    expect(googleAuthCtorSpy).toHaveBeenCalledTimes(1);
    expect(sheetsFactorySpy).toHaveBeenCalledTimes(1);
  });

  it('異なる spreadsheetId で呼んでも api クライアントは再利用される(認証セッション累積防止)', async () => {
    vi.resetModules();
    const { createSheetsValuesReader } = await import('@/infrastructure/master-catalog/google-sheets-master-catalog-gateway');
    createSheetsValuesReader({ spreadsheetId: 'sheet-2' });
    createSheetsValuesReader({ spreadsheetId: 'sheet-3' });

    expect(googleAuthCtorSpy).toHaveBeenCalledTimes(1);
    expect(sheetsFactorySpy).toHaveBeenCalledTimes(1);
  });
});
