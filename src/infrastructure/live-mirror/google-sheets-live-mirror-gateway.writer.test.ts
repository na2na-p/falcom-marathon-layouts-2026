// createSheetsValuesWriter の多段書込(update → 直下 clear → 右側 clear)を lock-in する回帰テスト。
// 実 Sheets へは接続せず、@googleapis/sheets を hoisted spy でモックする(既存 singleton test と同方式)。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getSpy, updateSpy, clearSpy } = vi.hoisted(() => ({
  getSpy: vi.fn(),
  updateSpy: vi.fn(),
  clearSpy: vi.fn(),
}));

vi.mock('@googleapis/sheets', () => ({
  auth: { GoogleAuth: vi.fn() },
  sheets: vi.fn(() => ({
    spreadsheets: {
      get: getSpy,
      values: { update: updateSpy, clear: clearSpy },
    },
  })),
}));

import { createSheetsValuesWriter } from '@/infrastructure/live-mirror/google-sheets-live-mirror-gateway';
import type { SheetMatrix } from '@/infrastructure/live-mirror/live-mirror-gateway';

// gid から解決されるライブtab の title(直書きせず metadata 経由で解決する対象)。
const LIVE_TITLE = 'ライブ';
const CONFIG = { spreadsheetId: 'sheet-x', tabGid: 7 };

// gid=7 のタブ title を LIVE_TITLE に解決するメタ応答。
const metaWithLiveTab = {
  data: {
    sheets: [{ properties: { sheetId: 7, title: LIVE_TITLE } }],
    namedRanges: undefined,
  },
};

// ヘッダ + 2 行(縮んだスケジュールを模す。旧行はこの直下に、旧列は右側 F 列以降に残りうる)。
const sampleRows: SheetMatrix = [
  ['順序', 'タイトル', '開始時刻', '予定時間', '準備時間'],
  ['1', 'タイトルA', '2026/05/16 20:00', '1:00:00', '0:17:56'],
  ['2', 'タイトルB', '', '0:45:00', '0:05:00'],
];

const anchoredRows: SheetMatrix = Array.from({ length: 16 }, (_, rowIndex) =>
  Array.from({ length: 6 }, (_, columnIndex) => `${rowIndex + 1}-${columnIndex + 1}`),
);

describe('createSheetsValuesWriter(多段書込: update → 直下 clear → 右側 clear)', () => {
  beforeEach(() => {
    getSpy.mockReset();
    updateSpy.mockReset();
    clearSpy.mockReset();
    getSpy.mockResolvedValue(metaWithLiveTab);
    updateSpy.mockResolvedValue({});
    clearSpy.mockResolvedValue({});
  });

  it('書込後に新データ直下(行数+1 行目以降・A..Z)を clear で消す', async () => {
    const write = createSheetsValuesWriter(CONFIG);

    await write(sampleRows);

    // 新データ直下から下(A<行数+1>:Z)をシート末尾まで消し、行が減ったときの残骸を除去する。
    expect(clearSpy).toHaveBeenNthCalledWith(1, {
      spreadsheetId: CONFIG.spreadsheetId,
      range: `'${LIVE_TITLE}'!A${sampleRows.length + 1}:Z`,
    });
  });

  it('行数が減った書込でも旧データ行を clear して現行行列に揃える', async () => {
    getSpy.mockResolvedValue({
      data: {
        sheets: [
          {
            properties: {
              sheetId: 7,
              title: LIVE_TITLE,
              gridProperties: { rowCount: 100, columnCount: 26 },
            },
          },
        ],
        namedRanges: undefined,
      },
    });
    const write = createSheetsValuesWriter(CONFIG);
    const currentRows: SheetMatrix = [sampleRows[0] ?? [], sampleRows[1] ?? []];

    await write(currentRows);

    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        requestBody: { values: currentRows.map((row) => [...row]) },
      }),
    );
    expect(clearSpy).toHaveBeenNthCalledWith(1, {
      spreadsheetId: CONFIG.spreadsheetId,
      range: `'${LIVE_TITLE}'!A${currentRows.length + 1}:Z`,
    });
  });

  it('書込後に新データの右隣(列数+1 列目以降・新データの行範囲)を clear で消す', async () => {
    const write = createSheetsValuesWriter(CONFIG);

    await write(sampleRows);

    expect(clearSpy).toHaveBeenCalledTimes(2);
    // 5 列なら F 列から右を 1..行数 行で消し、列構成が減ったときに残る旧列を除去する。
    expect(clearSpy).toHaveBeenNthCalledWith(2, {
      spreadsheetId: CONFIG.spreadsheetId,
      range: `'${LIVE_TITLE}'!F1:Z${sampleRows.length}`,
    });
  });

  it('列が 26 列以上のときは右側 clear を省く(列上限 Z に収まらないため)', async () => {
    const write = createSheetsValuesWriter(CONFIG);
    const wideHeader = Array.from({ length: 26 }, (_, i) => `列${i + 1}`);

    await write([wideHeader]);

    expect(clearSpy).toHaveBeenCalledTimes(1);
  });

  it('clear は update の後に呼ぶ(データを正した後に残骸を消す)', async () => {
    const write = createSheetsValuesWriter(CONFIG);

    await write(sampleRows);

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(clearSpy).toHaveBeenCalledTimes(2);
    const updateOrder = updateSpy.mock.invocationCallOrder[0];
    const clearOrder = clearSpy.mock.invocationCallOrder[0];
    if (updateOrder === undefined || clearOrder === undefined) {
      throw new Error('update / clear が呼ばれていない');
    }
    expect(updateOrder).toBeLessThan(clearOrder);
  });

  it('clear が reject した場合はエラーを伝播する(writer が握り潰さない)', async () => {
    const clearError = new Error('clear 失敗');
    clearSpy.mockRejectedValue(clearError);
    const write = createSheetsValuesWriter(CONFIG);

    await expect(write(sampleRows)).rejects.toBe(clearError);
    // update は先に成功済み(データ自体は正しく書けている)。
    expect(updateSpy).toHaveBeenCalledTimes(1);
  });

  it('anchor 未設定の update は 1 行目起点(A1)・USER_ENTERED・可変配列で書き込む(非回帰)', async () => {
    const write = createSheetsValuesWriter(CONFIG);

    await write(sampleRows);

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).toHaveBeenCalledWith({
      spreadsheetId: CONFIG.spreadsheetId,
      range: `'${LIVE_TITLE}'!A1`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: sampleRows.map((row) => [...row]) },
    });
  });

  it('名前付き範囲の行を起点に update と clear を行う', async () => {
    getSpy.mockResolvedValue({
      data: {
        sheets: [{ properties: { sheetId: 7, title: LIVE_TITLE } }],
        namedRanges: [
          {
            name: 'live_table_anchor',
            range: { sheetId: 7, startRowIndex: 6, endRowIndex: 7, startColumnIndex: 0, endColumnIndex: 1 },
          },
        ],
      },
    });
    const write = createSheetsValuesWriter({
      ...CONFIG,
      anchorRangeName: 'live_table_anchor',
    });

    await write(sampleRows);

    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ range: `'${LIVE_TITLE}'!A7` }),
    );
    expect(clearSpy).toHaveBeenNthCalledWith(1, {
      spreadsheetId: CONFIG.spreadsheetId,
      range: `'${LIVE_TITLE}'!A${7 + sampleRows.length}:Z`,
    });
    expect(clearSpy).toHaveBeenNthCalledWith(2, {
      spreadsheetId: CONFIG.spreadsheetId,
      range: `'${LIVE_TITLE}'!F7:Z${7 + sampleRows.length - 1}`,
    });
  });

  it('grid 外から始まる clear を省く', async () => {
    getSpy.mockResolvedValue({
      data: {
        sheets: [
          {
            properties: {
              sheetId: 7,
              title: LIVE_TITLE,
              gridProperties: { rowCount: 22, columnCount: 6 },
            },
          },
        ],
        namedRanges: [
          {
            name: 'live_table_anchor',
            range: { sheetId: 7, startRowIndex: 6, endRowIndex: 7, startColumnIndex: 0, endColumnIndex: 1 },
          },
        ],
      },
    });
    const write = createSheetsValuesWriter({ ...CONFIG, anchorRangeName: 'live_table_anchor' });

    await write(anchoredRows);

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(clearSpy).not.toHaveBeenCalled();
  });

  it('grid 内から始まる直下 clear だけを行う', async () => {
    getSpy.mockResolvedValue({
      data: {
        sheets: [
          {
            properties: {
              sheetId: 7,
              title: LIVE_TITLE,
              gridProperties: { rowCount: 30, columnCount: 6 },
            },
          },
        ],
        namedRanges: [
          {
            name: 'live_table_anchor',
            range: { sheetId: 7, startRowIndex: 6, endRowIndex: 7, startColumnIndex: 0, endColumnIndex: 1 },
          },
        ],
      },
    });
    const write = createSheetsValuesWriter({ ...CONFIG, anchorRangeName: 'live_table_anchor' });

    await write(anchoredRows);

    expect(clearSpy).toHaveBeenCalledTimes(1);
    expect(clearSpy).toHaveBeenCalledWith({
      spreadsheetId: CONFIG.spreadsheetId,
      range: `'${LIVE_TITLE}'!A23:Z`,
    });
  });

  it('grid 内から始まる右側 clear だけを行う', async () => {
    getSpy.mockResolvedValue({
      data: {
        sheets: [
          {
            properties: {
              sheetId: 7,
              title: LIVE_TITLE,
              gridProperties: { rowCount: 22, columnCount: 10 },
            },
          },
        ],
        namedRanges: [
          {
            name: 'live_table_anchor',
            range: { sheetId: 7, startRowIndex: 6, endRowIndex: 7, startColumnIndex: 0, endColumnIndex: 1 },
          },
        ],
      },
    });
    const write = createSheetsValuesWriter({ ...CONFIG, anchorRangeName: 'live_table_anchor' });

    await write(anchoredRows);

    expect(clearSpy).toHaveBeenCalledTimes(1);
    expect(clearSpy).toHaveBeenCalledWith({
      spreadsheetId: CONFIG.spreadsheetId,
      range: `'${LIVE_TITLE}'!G7:Z22`,
    });
  });

  it('同名の名前付き範囲が別タブにしかなければ update を呼ばず失敗する', async () => {
    getSpy.mockResolvedValue({
      data: {
        sheets: [{ properties: { sheetId: 7, title: LIVE_TITLE } }],
        namedRanges: [
          {
            name: 'live_table_anchor',
            range: { sheetId: 8, startRowIndex: 6, endRowIndex: 7, startColumnIndex: 0, endColumnIndex: 1 },
          },
        ],
      },
    });
    const write = createSheetsValuesWriter({ ...CONFIG, anchorRangeName: 'live_table_anchor' });

    await expect(write(sampleRows)).rejects.toThrow('live_table_anchor');
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('名前付き範囲一覧が無ければ update を呼ばず失敗する', async () => {
    getSpy.mockResolvedValue({
      data: { sheets: [{ properties: { sheetId: 7, title: LIVE_TITLE } }] },
    });
    const write = createSheetsValuesWriter({ ...CONFIG, anchorRangeName: 'live_table_anchor' });

    await expect(write(sampleRows)).rejects.toThrow('gid=7');
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it.each([
    { sheetId: 7, startRowIndex: 6, endRowIndex: 7, startColumnIndex: 1, endColumnIndex: 2 },
    { sheetId: 7, startRowIndex: 4, endRowIndex: 4, startColumnIndex: 0, endColumnIndex: 1 },
    { sheetId: 7 },
    { sheetId: 7, startColumnIndex: 0, endColumnIndex: 1 },
  ])('不正なアンカー %j では更新も消去も発行しない', async (range) => {
    getSpy.mockResolvedValue({
      data: {
        sheets: [{ properties: { sheetId: 7, title: LIVE_TITLE } }],
        namedRanges: [{ name: 'anchor', range }],
      },
    });
    const write = createSheetsValuesWriter({ ...CONFIG, anchorRangeName: 'anchor' });

    await expect(write(sampleRows)).rejects.toThrow('anchor');
    expect(updateSpy).not.toHaveBeenCalled();
    expect(clearSpy).not.toHaveBeenCalled();
  });

  it.each([
    { rows: anchoredRows.slice(0, 15), range: "'ライブ'!A22:Z" },
    { rows: anchoredRows.map((row) => row.slice(0, 5)), range: "'ライブ'!F7:Z22" },
  ])('grid 末尾と開始セルが一致する消去は発行する ($range)', async ({ rows, range }) => {
    getSpy.mockResolvedValue({
      data: {
        sheets: [{ properties: {
          sheetId: 7, title: LIVE_TITLE, gridProperties: { rowCount: 22, columnCount: 6 },
        } }],
        namedRanges: [{ name: 'anchor', range: {
          sheetId: 7, startRowIndex: 6, endRowIndex: 7, startColumnIndex: 0, endColumnIndex: 1,
        } }],
      },
    });
    const write = createSheetsValuesWriter({ ...CONFIG, anchorRangeName: 'anchor' });

    await write(rows);

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(clearSpy).toHaveBeenCalledExactlyOnceWith({ spreadsheetId: CONFIG.spreadsheetId, range });
  });

  it.each([undefined, null])('grid 寸法が %s なら直下と右側を消去する', async (size) => {
    getSpy.mockResolvedValue({
      data: {
        sheets: [{ properties: {
          sheetId: 7, title: LIVE_TITLE, gridProperties: { rowCount: size, columnCount: size },
        } }],
        namedRanges: [{ name: 'anchor', range: {
          sheetId: 7, startRowIndex: 6, endRowIndex: 7, startColumnIndex: 0, endColumnIndex: 1,
        } }],
      },
    });
    const write = createSheetsValuesWriter({ ...CONFIG, anchorRangeName: 'anchor' });

    await write(anchoredRows);

    expect(clearSpy).toHaveBeenCalledTimes(2);
    expect(clearSpy).toHaveBeenNthCalledWith(1, {
      spreadsheetId: CONFIG.spreadsheetId, range: "'ライブ'!A23:Z",
    });
    expect(clearSpy).toHaveBeenNthCalledWith(2, {
      spreadsheetId: CONFIG.spreadsheetId, range: "'ライブ'!G7:Z22",
    });
  });
});
