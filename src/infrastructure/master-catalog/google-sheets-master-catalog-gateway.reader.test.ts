// createSheetsValuesReader のタブ解決(gid → タブ名)を lock-in する回帰テスト。
// 実 Sheets へは接続せず、@googleapis/sheets を hoisted spy でモックする(既存 singleton test と同方式)。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getSpy, batchGetSpy } = vi.hoisted(() => ({
  getSpy: vi.fn(),
  batchGetSpy: vi.fn(),
}));

vi.mock('@googleapis/sheets', () => ({
  auth: { GoogleAuth: vi.fn() },
  sheets: vi.fn(() => ({
    spreadsheets: {
      get: getSpy,
      values: { batchGet: batchGetSpy },
    },
  })),
}));

import { createSheetsValuesReader } from '@/infrastructure/master-catalog/google-sheets-master-catalog-gateway';

// 本番シートを模したタブ構成: 先頭タブ(gid=0)はマスタではなく、マスタ / 出演者は別 gid。
const meta = {
  data: {
    sheets: [
      { properties: { sheetId: 0, title: '運営メモ' } },
      { properties: { sheetId: 123456789, title: 'スケジュールマスタ' } },
      { properties: { sheetId: 987654321, title: '出演者マスタ' } },
      { properties: { sheetId: 42, title: 'performer' } },
    ],
  },
};

describe('createSheetsValuesReader(タブ解決)', () => {
  beforeEach(() => {
    getSpy.mockReset();
    batchGetSpy.mockReset();
    getSpy.mockResolvedValue(meta);
    batchGetSpy.mockResolvedValue({
      data: { valueRanges: [{ values: [['h']] }, { values: [['p']] }] },
    });
  });

  it('masterTabGid / performerTabGid で指定した gid のタブ名を batchGet の range に使う', async () => {
    const read = createSheetsValuesReader({
      spreadsheetId: 'sheet-x',
      masterTabGid: 123456789,
      performerTabGid: 987654321,
    });

    const result = await read();

    expect(batchGetSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        spreadsheetId: 'sheet-x',
        ranges: ['スケジュールマスタ', '出演者マスタ'],
      }),
    );
    expect(result.master).toEqual([['h']]);
    expect(result.performer).toEqual([['p']]);
  });

  it('gid 未指定なら gid=0 のタブと "performer" という名前のタブを読む', async () => {
    const read = createSheetsValuesReader({ spreadsheetId: 'sheet-x' });

    await read();

    expect(batchGetSpy).toHaveBeenCalledWith(
      expect.objectContaining({ ranges: ['運営メモ', 'performer'] }),
    );
  });

  it('masterTabGid に該当するタブが無ければ gid を含むエラーを投げる(batchGet は呼ばない)', async () => {
    const read = createSheetsValuesReader({
      spreadsheetId: 'sheet-x',
      masterTabGid: 999,
    });

    await expect(read()).rejects.toThrow('gid=999');
    expect(batchGetSpy).not.toHaveBeenCalled();
  });

  it('performerTabGid に該当するタブが無ければ gid を含むエラーを投げる(batchGet は呼ばない)', async () => {
    const read = createSheetsValuesReader({
      spreadsheetId: 'sheet-x',
      masterTabGid: 123456789,
      performerTabGid: 777,
    });

    await expect(read()).rejects.toThrow('gid=777');
    expect(batchGetSpy).not.toHaveBeenCalled();
  });
});
