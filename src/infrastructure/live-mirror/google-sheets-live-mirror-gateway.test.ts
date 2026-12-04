import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LiveSchedulePublicationEntry } from '@/application/live-schedule-publisher';
import { delayWithAbort } from '@/infrastructure/abortable-delay';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { createLiveMirrorGateway } from '@/infrastructure/live-mirror/google-sheets-live-mirror-gateway';
import type {
  RetryConfig,
  SheetMatrix,
  SheetWriter,
} from '@/infrastructure/live-mirror/live-mirror-gateway';

// 待機しない sleep モック(呼出遅延のみ記録する)。
vi.mock('@/infrastructure/abortable-delay', { spy: true });
afterEach(() => { vi.mocked(delayWithAbort).mockRestore(); });

const createGateway = (
  operation: SheetWriter,
  retry: Parameters<typeof createLiveMirrorGateway>[1],
  sleep?: typeof delayWithAbort,
): ReturnType<typeof createLiveMirrorGateway> => {
  if (sleep !== undefined) vi.mocked(delayWithAbort).mockImplementation(sleep);
  return createLiveMirrorGateway(operation, retry);
};

const createSleepMock = (): ReturnType<typeof vi.fn<(ms: number) => Promise<void>>> => {
  const sleep = vi.fn<(ms: number) => Promise<void>>();
  sleep.mockResolvedValue(undefined);
  return sleep;
};

// 列順・書式系テスト共通のリトライ無し設定(リトライ挙動の検証は「書込リトライ」describe で別途行う)。
const TEST_NO_RETRY: RetryConfig = { errorReporter: NOOP_ERROR_REPORTER, maxAttempts: 1, baseDelayMs: 0 };

// 2026-05-16 20:00:00 JST = 2026-05-16 11:00:00 UTC。内部表現は ISO 8601 文字列で揃える。
const SAMPLE_ISO = new Date(Date.UTC(2026, 4, 16, 11, 0, 0)).toISOString();

const baseEntry: LiveSchedulePublicationEntry = {
  startTime: SAMPLE_ISO,
  gameTitle: 'タイトルA',
  category: 'Any%',
  runnerNames: ['走者A'],
  platform: 'PS5',
  estimateSeconds: 90 * 60, // 1:30:00
};

describe('LiveSchedulePublisher', () => {
  describe('mirror(書出し:列順・書式)', () => {
    it('ヘッダ + 1行を確定列順(時間(JST)/ゲームタイトル/カテゴリ/走者/予定時間/機種)で書き込む', async () => {
      const writer = vi.fn<(rows: SheetMatrix) => Promise<void>>();
      writer.mockResolvedValue(undefined);
      const gateway = createGateway(writer, TEST_NO_RETRY);

      const result = await gateway.mirror([baseEntry]);

      expect(result.success).toBe(true);
      const rows = writer.mock.calls[0]?.[0];
      // 順序列・準備時間列・GameID 列・完了経過秒列は視聴者の関心外のため出力対象外。
      expect(rows?.[0]).toEqual([
        '時間(JST)',
        'ゲームタイトル',
        'カテゴリ',
        '走者',
        '予定時間',
        '機種',
      ]);
      expect(rows?.[1]).toEqual([
        '2026/05/16 20:00',
        'タイトルA',
        'Any%',
        '走者A',
        '1:30:00',
        'PS5',
      ]);
    });

    it('startTime が空文字(未確定)の行は時間(JST)列を空セルで書き込む', async () => {
      const writer = vi.fn<(rows: SheetMatrix) => Promise<void>>();
      writer.mockResolvedValue(undefined);
      const gateway = createGateway(writer, TEST_NO_RETRY);

      // current 未開始 / 予定未確定 を空文字で受けるケース(extension 層が描き分け済み)。
      const result = await gateway.mirror([{ ...baseEntry, startTime: '' }]);

      expect(result.success).toBe(true);
      // 時間(JST)は 1 列目(index=0)。
      expect(writer.mock.calls[0]?.[0]?.[1]?.[0]).toBe('');
    });

    it('タイトル空文字(catalog 未解決)はそのまま空セルで書き込む(書出しを止めない)', async () => {
      const writer = vi.fn<(rows: SheetMatrix) => Promise<void>>();
      writer.mockResolvedValue(undefined);
      const gateway = createGateway(writer, TEST_NO_RETRY);

      const result = await gateway.mirror([{ ...baseEntry, gameTitle: '' }]);

      expect(result.success).toBe(true);
      // タイトルは 2 列目(index=1)。
      expect(writer.mock.calls[0]?.[0]?.[1]?.[1]).toBe('');
    });

    it('走者 2 名以上は走者列を「、」で連結して書き込む', async () => {
      const writer = vi.fn<(rows: SheetMatrix) => Promise<void>>();
      writer.mockResolvedValue(undefined);
      const gateway = createGateway(writer, TEST_NO_RETRY);

      const result = await gateway.mirror([
        { ...baseEntry, runnerNames: ['走者A', '走者B'] },
      ]);

      expect(result.success).toBe(true);
      // 走者は 4 列目(index=3)。
      expect(writer.mock.calls[0]?.[0]?.[1]?.[3]).toBe('走者A、走者B');
    });

    it('空のエントリ配列でもヘッダのみを書き込む', async () => {
      const writer = vi.fn<(rows: SheetMatrix) => Promise<void>>();
      writer.mockResolvedValue(undefined);
      const gateway = createGateway(writer, TEST_NO_RETRY);

      const result = await gateway.mirror([]);

      expect(result.success).toBe(true);
      const rows = writer.mock.calls[0]?.[0];
      expect(rows).toEqual([['時間(JST)', 'ゲームタイトル', 'カテゴリ', '走者', '予定時間', '機種']]);
    });
  });

  describe('mirror(失敗握り)', () => {
    it('writer が一度だけ throw し maxAttempts=1 (リトライ無し)なら Result.error(EXTERNAL) を返す', async () => {
      const writer = vi.fn<(rows: SheetMatrix) => Promise<void>>();
      writer.mockRejectedValue(new Error('単発失敗'));
      const gateway = createGateway(writer, TEST_NO_RETRY);

      const result = await gateway.mirror([baseEntry]);

      // ベストエフォート: throw を握って Result.error(EXTERNAL)で返す(呼出側ハンドラが表示継続)。
      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error.code).toBe('EXTERNAL');
      // 1試行のみ (TEST_NO_RETRY: maxAttempts=1)。
      expect(writer.mock.calls).toHaveLength(1);
    });

    it('EXTERNAL エラーは元 throw を cause に保持する(ハンドラ通知用)', async () => {
      const writer = vi.fn<(rows: SheetMatrix) => Promise<void>>();
      const networkError = new Error('接続断');
      writer.mockRejectedValue(networkError);
      const gateway = createGateway(writer, TEST_NO_RETRY);

      const result = await gateway.mirror([baseEntry]);

      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error.cause).toBe(networkError);
    });
  });

  describe('書込リトライ', () => {
    // 接続断リトライ (MasterCatalogSource と対称・障害遮断)。
    // retry は呼出必須のため、リトライ挙動の検証は明示 RETRY を渡す。sleep は待たない実装を注入する。
    const RETRY: RetryConfig = { errorReporter: NOOP_ERROR_REPORTER, maxAttempts: 3, baseDelayMs: 100 };

    it('writer 成功時はリトライせず sleep を呼ばない', async () => {
      const writer = vi.fn<(rows: SheetMatrix) => Promise<void>>();
      writer.mockResolvedValue(undefined);
      const sleep = createSleepMock();
      const gateway = createGateway(writer, RETRY, sleep);

      const result = await gateway.mirror([baseEntry]);

      expect(result.success).toBe(true);
      expect(writer.mock.calls).toHaveLength(1);
      expect(sleep.mock.calls).toHaveLength(0);
    });

    it('一時失敗後に成功すれば指数バックオフでリトライして Result.ok を返す', async () => {
      const writer = vi.fn<(rows: SheetMatrix) => Promise<void>>();
      writer
        .mockRejectedValueOnce(new Error('一時失敗1'))
        .mockRejectedValueOnce(new Error('一時失敗2'))
        .mockResolvedValue(undefined);
      const sleep = createSleepMock();
      const gateway = createGateway(writer, RETRY, sleep);

      const result = await gateway.mirror([baseEntry]);

      expect(result.success).toBe(true);
      expect(writer.mock.calls).toHaveLength(3);
      // baseDelayMs * 2^(attempt-1) = 100, 200
      expect(sleep.mock.calls.map((call) => call[0])).toEqual([100, 200]);
    });

    it('全試行失敗時は throw せず Result.error(EXTERNAL)を返し cause に元 error を持つ', async () => {
      const writer = vi.fn<(rows: SheetMatrix) => Promise<void>>();
      const networkError = new Error('恒常失敗');
      writer.mockRejectedValue(networkError);
      const sleep = createSleepMock();
      const gateway = createGateway(writer, RETRY, sleep);

      const result = await gateway.mirror([baseEntry]);

      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error.code).toBe('EXTERNAL');
      // 接続断の診断のため cause に元 error を保持(ハンドラ通知用)。
      expect(result.error.cause).toBe(networkError);
      expect(writer.mock.calls).toHaveLength(3);
      expect(sleep.mock.calls).toHaveLength(2);
    });

    it('maxAttempts=1 を明示指定すると 1 試行のみ・sleep を呼ばない (MasterCatalog と対称)', async () => {
      const writer = vi.fn<(rows: SheetMatrix) => Promise<void>>();
      writer.mockRejectedValue(new Error('単発失敗'));
      const sleep = createSleepMock();
      // maxAttempts=1 はリトライ無しを意味する境界条件 (MasterCatalog と対称)。
      const gateway = createGateway(writer, TEST_NO_RETRY, sleep);

      const result = await gateway.mirror([baseEntry]);

      expect(result.success).toBe(false);
      // 1試行のみ・sleep 呼出なし(=リトライ無し)。
      expect(writer.mock.calls).toHaveLength(1);
      expect(sleep.mock.calls).toHaveLength(0);
    });
  });
});
