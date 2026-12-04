import { describe, expect, it, vi } from 'vitest';

import { readSheetsConfigFromEnv } from '@/bundle/extension/sheets-config-env';

describe('readSheetsConfigFromEnv', () => {
  it('空白付きの gid 0 を未設定にせず設定値として返す', () => {
    const onInvalid = vi.fn();
    expect(readSheetsConfigFromEnv({ MASTER_SHEETS_TAB_GID: ' 0 ' }, onInvalid))
      .toEqual({ masterTabGid: 0 });
    expect(onInvalid).not.toHaveBeenCalled();
  });

  it('設定済みの値だけをキーとして持つ(未設定キーは存在しない)', () => {
    expect(
      readSheetsConfigFromEnv({
        MASTER_SHEETS_SPREADSHEET_ID: 'master-id',
        MASTER_SHEETS_TAB_GID: '123456789',
        PERFORMER_SHEETS_TAB_GID: '987654321',
        LIVE_SHEETS_SPREADSHEET_ID: 'live-id',
        LIVE_SHEETS_TAB_GID: '246813579',
        LIVE_SHEETS_ANCHOR_NAME: ' live_table_anchor ',
      }),
    ).toEqual({
      masterSpreadsheetId: 'master-id',
      masterTabGid: 123456789,
      performerTabGid: 987654321,
      liveSpreadsheetId: 'live-id',
      liveTabGid: 246813579,
      liveAnchorRangeName: 'live_table_anchor',
    });
  });

  it.each(['', '   ', undefined])('空の gid (%s) / ID はキーを持たず誤設定も通知しない', (raw) => {
    const onInvalid = vi.fn();
    expect(
      readSheetsConfigFromEnv({
        MASTER_SHEETS_SPREADSHEET_ID: 'master-id',
        MASTER_SHEETS_TAB_GID: raw,
        PERFORMER_SHEETS_TAB_GID: raw,
        LIVE_SHEETS_SPREADSHEET_ID: '',
        LIVE_SHEETS_TAB_GID: raw,
        LIVE_SHEETS_ANCHOR_NAME: '',
      }, onInvalid),
    ).toEqual({ masterSpreadsheetId: 'master-id' });
    expect(onInvalid).not.toHaveBeenCalled();
  });

  it('env に何も無ければ空の設定を返す', () => {
    expect(readSheetsConfigFromEnv({})).toEqual({});
  });

  it('ライブtab の名前付き範囲名が空白だけならキーを持たない', () => {
    expect(
      readSheetsConfigFromEnv({ LIVE_SHEETS_ANCHOR_NAME: '   ' }),
    ).toEqual({});
    expect(readSheetsConfigFromEnv({})).not.toHaveProperty(
      'liveAnchorRangeName',
    );
  });

  it.each(['12345678o', 'abc', '1.5', '-1'])(
    '不正な gid (%s) はキーを持たず変数名と生の値を通知する', (raw) => {
    const onInvalid = vi.fn<(envName: string, raw: string) => void>();
    const config = readSheetsConfigFromEnv(
      {
        MASTER_SHEETS_TAB_GID: raw,
        PERFORMER_SHEETS_TAB_GID: '',
        LIVE_SHEETS_TAB_GID: '246813579',
      },
      onInvalid,
    );

    expect(config).toEqual({ liveTabGid: 246813579 });
    // 空文字は「未設定」なので通知しない。誤設定だけを 1 件通知する。
    expect(onInvalid).toHaveBeenCalledTimes(1);
    expect(onInvalid).toHaveBeenCalledWith('MASTER_SHEETS_TAB_GID', raw);
  });
});
