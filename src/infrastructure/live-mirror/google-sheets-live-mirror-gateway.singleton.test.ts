// 書き込み先を作るたびに認証セッションや HTTP keep-alive socket が増えないようにする。
import { describe, expect, it, vi } from 'vitest';

const { googleAuthCtorSpy, sheetsFactorySpy } = vi.hoisted(() => ({
  googleAuthCtorSpy: vi.fn(),
  sheetsFactorySpy: vi.fn(() => ({
    spreadsheets: {
      get: vi.fn(),
      values: { update: vi.fn() },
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

describe('書き込みクライアントの認証セッションと API クライアントの再利用', () => {
  it('同一 config で 2 回呼んでも new auth.GoogleAuth と sheets() の生成はそれぞれ 1 回に抑えられる', async () => {
    vi.resetModules();
    const { createSheetsValuesWriter } = await import('@/infrastructure/live-mirror/google-sheets-live-mirror-gateway');
    const config = { spreadsheetId: 'sheet-1', tabGid: 0 };
    createSheetsValuesWriter(config);
    createSheetsValuesWriter(config);

    expect(googleAuthCtorSpy).toHaveBeenCalledTimes(1);
    expect(sheetsFactorySpy).toHaveBeenCalledTimes(1);
  });

  it('異なる config (spreadsheetId/tabGid) で呼んでも api クライアントは再利用される', async () => {
    vi.resetModules();
    const { createSheetsValuesWriter } = await import('@/infrastructure/live-mirror/google-sheets-live-mirror-gateway');
    createSheetsValuesWriter({ spreadsheetId: 'sheet-2', tabGid: 42 });
    createSheetsValuesWriter({ spreadsheetId: 'sheet-3', tabGid: 99 });

    expect(googleAuthCtorSpy).toHaveBeenCalledTimes(1);
    expect(sheetsFactorySpy).toHaveBeenCalledTimes(1);
  });
});
