import { describe, expect, it } from 'vitest';

import type { LiveSchedulePublicationEntry } from '@/application/live-schedule-publisher';
import {
  buildLiveRows,
} from '@/infrastructure/live-mirror/build-live-rows';

// 視聴者向けライブtab の確定列(時間(JST)/ゲームタイトル/カテゴリ/走者/予定時間/機種)と
// 各セルの射影規約(走者=「、」連結・未解決は空セル)を buildLiveRows 経由で固定する。

// 射影検証用の基準 entry(走者1名・全列充足)。各テストは必要列のみ override する。
const baseEntry: LiveSchedulePublicationEntry = {
  startTime: '2026-06-21T10:01:40.000Z', // JST 19:01(秒は分丸めで切り捨て)
  gameTitle: 'タイトルA',
  category: 'Any%',
  runnerNames: ['走者X'],
  platform: 'PS5',
  estimateSeconds: 90 * 60, // 1:30:00
};

describe('buildLiveRows', () => {
  describe('LIVE_TAB_HEADERS', () => {
    it('視聴者向けの確定 6 列をマスタのスケジュールタブと同じヘッダ名・この順で公開する', () => {
      expect(buildLiveRows([])[0]).toEqual([
        '時間(JST)',
        'ゲームタイトル',
        'カテゴリ',
        '走者',
        '予定時間',
        '機種',
      ]);
    });
  });

  describe('toRow(1 行射影)', () => {
    it('先頭行はヘッダ・各エントリ行が後続する', () => {
      const rows = buildLiveRows([baseEntry]);
      expect(rows[0]?.[0]).toBe('時間(JST)');
      expect(rows).toHaveLength(2);
    });

    it('走者1名の行を確定列順で射影する', () => {
      const rows = buildLiveRows([baseEntry]);
      expect(rows[1]).toEqual([
        '2026/06/21 19:01',
        'タイトルA',
        'Any%',
        '走者X',
        '1:30:00',
        'PS5',
      ]);
    });

    it('走者2名以上は走者列を「、」で連結する(形式列は持たない)', () => {
      const rows = buildLiveRows([
        { ...baseEntry, runnerNames: ['走者X', '走者Y'] },
      ]);
      // 走者=index3。
      expect(rows[1]?.[3]).toBe('走者X、走者Y');
      expect(rows[1]).toHaveLength(6);
    });

    it('catalog 未解決(カテゴリ/走者/機種が空)は空セルで書き出す', () => {
      const rows = buildLiveRows([
        {
          startTime: '',
          gameTitle: '',
          category: '',
          runnerNames: [],
          platform: '',
          estimateSeconds: 0,
        },
      ]);
      expect(rows[1]).toEqual(['', '', '', '', '0:00:00', '']);
    });
  });
});
