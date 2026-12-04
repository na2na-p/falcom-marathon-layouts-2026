import { Registry } from '@prometheus-io/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LiveScheduleMirrorSynchronizer } from '@/application/live-schedule-mirror-synchronizer';
import type { LiveSchedulePublicationEntry } from '@/application/live-schedule-publisher';
import { Game } from '@/domain/game/game';
import { GameCatalog } from '@/domain/game/game-catalog';
import { LiveSchedule } from '@/domain/progress/live-schedule';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import { ok } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { createLiveMirrorGateway } from '@/infrastructure/live-mirror/google-sheets-live-mirror-gateway';
import type { SheetWriter } from '@/infrastructure/live-mirror/live-mirror-gateway';
import { LiveMirrorSynchronizationQueue } from '@/infrastructure/live-mirror/live-mirror-synchronization-queue';
import { createUnconfiguredMirrorGateway } from '@/infrastructure/live-mirror/unconfigured-live-mirror-gateway';
import { createAppMetrics } from '@/infrastructure/metrics/app-metrics';

afterEach(() => { vi.useRealTimers(); });

const retry = { errorReporter: NOOP_ERROR_REPORTER, maxAttempts: 1, baseDelayMs: 0 };
const entry = (overrides: Partial<LiveSchedulePublicationEntry> = {}): LiveSchedulePublicationEntry => ({
  startTime: '2026-01-01T03:10:10Z', gameTitle: 'ゲームA', category: '通常',
  runnerNames: ['走者A'], platform: 'PC', estimateSeconds: 600, ...overrides,
});
const schedule = (entries: readonly ProgressEntryDTO[]): LiveSchedule => {
  const result = LiveSchedule.create({ entries });
  if (!result.success) throw new Error(result.error.message);
  return result.data;
};
const catalog = (): GameCatalog => {
  const games = ['a', 'b'].map((id) => {
    const result = Game.create({
      id, title: `ゲーム${id}`, estimateSeconds: 600, defaultPrepSeconds: 0,
      performers: [{ id: `runner-${id}`, displayName: '走者A', role: 'runner' }],
    });
    if (!result.success) throw new Error(result.error.message);
    return result.data;
  });
  const result = GameCatalog.create(games);
  if (!result.success) throw new Error(result.error.message);
  return result.data;
};

describe('ライブシートの公開境界', () => {
  it('未設定なら生成時だけ警告し、繰り返し要求されても書込件数と成功時刻を変えない', async () => {
    const registry = new Registry();
    using metrics = createAppMetrics(registry, { schedule: () => [], timer: () => '', spotify: () => undefined });
    metrics.recordLiveMirror('ok');
    metrics.recordLiveMirror('error');
    const before = (await registry.metrics()).match(/^falcom_marathon_live_mirror_.*$/gmu);
    const warn = vi.fn<(message: string) => void>();
    const gateway = createUnconfiguredMirrorGateway(warn);
    expect.soft(warn).toHaveBeenCalledExactlyOnceWith(
      'live mirror gateway 未設定(LIVE_SHEETS_SPREADSHEET_ID/credentials を確認)',
    );
    expect.soft(await gateway.mirror([entry()])).toEqual(ok('disabled'));
    const onMirrorFailure = vi.fn();
    const queue = new LiveMirrorSynchronizationQueue({
      metrics, errorReporter: NOOP_ERROR_REPORTER, onMirrorFailure,
      synchronize: (): ReturnType<typeof gateway.mirror> => gateway.mirror([]),
    });
    for (const entries of [[], [{ gameId: 'a', status: 'scheduled' as const }], []]) {
      queue.request(schedule(entries));
      await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    }
    expect.soft((await registry.metrics()).match(/^falcom_marathon_live_mirror_.*$/gmu)).toEqual(before);
    expect.soft(onMirrorFailure).not.toHaveBeenCalled();
    expect.soft(warn).toHaveBeenCalledTimes(1);
  });

  it('秒だけの変化は整形後に同一と判定し、分が変わると書き込む', async () => {
    const write = vi.fn<SheetWriter>().mockResolvedValue(undefined);
    const gateway = createLiveMirrorGateway(write, retry);
    await gateway.mirror([entry()]);
    await gateway.mirror([entry({ startTime: '2026-01-01T03:10:20Z' })]);
    await gateway.mirror([entry({ startTime: '2026-01-01T03:10:30Z' })]);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]?.[0][1]?.[0]).toBe('2026/01/01 12:10');
    await gateway.mirror([entry({ startTime: '2026-01-01T03:11:00Z' })]);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1]?.[0][1]?.[0]).toBe('2026/01/01 12:11');
  });

  it.each([
    { startTime: '2026-01-01T03:11:00Z' }, { gameTitle: 'ゲームB' }, { category: '短縮' },
    { runnerNames: ['走者B', '走者C'] }, { estimateSeconds: 601 }, { platform: '別機種' },
  ])('公開列のどのセルが変わっても書き込む: %j', async (overrides) => {
    const write = vi.fn<SheetWriter>().mockResolvedValue(undefined);
    const gateway = createLiveMirrorGateway(write, retry);
    await gateway.mirror([entry()]);
    await gateway.mirror([entry(overrides)]);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('行順と行数の変化を書き込み、最初の空予定も一度だけ書き込む', async () => {
    const write = vi.fn<SheetWriter>().mockResolvedValue(undefined);
    const gateway = createLiveMirrorGateway(write, retry);
    await gateway.mirror([]);
    await gateway.mirror([]);
    expect(write).toHaveBeenCalledTimes(1);
    const other = entry({ gameTitle: 'ゲームB' });
    await gateway.mirror([entry(), other]);
    await gateway.mirror([other, entry()]);
    await gateway.mirror([other]);
    expect(write).toHaveBeenCalledTimes(4);
  });

  it('書込失敗後の同じ要求を再試行し、最後に成功した行列だけを比較対象にする', async () => {
    const write = vi.fn<SheetWriter>().mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('書込失敗')).mockResolvedValue(undefined);
    const gateway = createLiveMirrorGateway(write, retry);
    await gateway.mirror([entry()]);
    const changed = entry({ gameTitle: 'ゲームB' });
    expect((await gateway.mirror([changed])).success).toBe(false);
    expect((await gateway.mirror([entry()])).success).toBe(true);
    expect(write).toHaveBeenCalledTimes(2);
    expect((await gateway.mirror([changed])).success).toBe(true);
    await gateway.mirror([changed]);
    expect(write).toHaveBeenCalledTimes(3);
  });

  it('最初の書込が例外になっても同じ空予定を再試行する', async () => {
    const write = vi.fn<SheetWriter>().mockRejectedValueOnce(new Error('接続断')).mockResolvedValue(undefined);
    const gateway = createLiveMirrorGateway(write, retry);
    expect((await gateway.mirror([])).success).toBe(false);
    expect((await gateway.mirror([])).success).toBe(true);
    await gateway.mirror([]);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('再要求の省略は成功件数と成功時刻を変えず、中止と状態変更の公開行差分は計上する', async () => {
    const registry = new Registry();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(123_000);
    using metrics = createAppMetrics(registry, { schedule: () => [], timer: () => '', spotify: () => undefined });
    const write = vi.fn<SheetWriter>().mockResolvedValue(undefined);
    const gameCatalogRepository: GameCatalogRepository = {
      load: () => ok(catalog()), save: () => ok(undefined),
    };
    const runRepository: RunRepository = {
      findByGameId: () => ok(undefined), save: () => ok(undefined),
      remove: () => ok(undefined), removeAll: () => ok(undefined),
    };
    const synchronizer = new LiveScheduleMirrorSynchronizer({
      gameCatalogRepository, runRepository,
      mirrorGateway: createLiveMirrorGateway(write, retry),
    });
    const onMirrorFailure = vi.fn();
    const queue = new LiveMirrorSynchronizationQueue({
      metrics, errorReporter: NOOP_ERROR_REPORTER, onMirrorFailure,
      synchronize: (value): ReturnType<LiveScheduleMirrorSynchronizer['synchronize']> =>
        synchronizer.synchronize(value),
    });
    const first: ProgressEntryDTO = { gameId: 'a', status: 'scheduled', scheduledStartTime: '2026-01-01T03:10:10Z' };
    const second: ProgressEntryDTO = { ...first, gameId: 'b' };
    queue.request(schedule([first, second]));
    await vi.waitFor(async () => {
      expect(await registry.metrics()).toContain('falcom_marathon_live_mirror_writes_total{result="ok"} 1');
    });
    queue.request(schedule([{ ...first, scheduledStartTime: '2026-01-01T03:10:20Z' }, second]));
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    const unchanged = await registry.metrics();
    expect(unchanged).toContain('falcom_marathon_live_mirror_writes_total{result="ok"} 1');
    expect(unchanged).toContain('falcom_marathon_live_mirror_last_success_timestamp_seconds 123');
    expect(unchanged).not.toContain('falcom_marathon_live_mirror_writes_total{result="error"}');
    vi.setSystemTime(456_000);
    queue.request(schedule([second, first]));
    await vi.waitFor(() => { expect(write).toHaveBeenCalledTimes(2); });
    queue.request(schedule([{ ...second, status: 'cancelled' }, first]));
    await vi.waitFor(() => { expect(write).toHaveBeenCalledTimes(3); });
    queue.request(schedule([{ ...first, status: 'current' }]));
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    expect(write).toHaveBeenCalledTimes(3);
    queue.request(schedule([{ ...first, status: 'closing', actualStartTime: '2026-01-01T03:00:00Z' }]));
    await vi.waitFor(async () => {
      expect(await registry.metrics()).toContain('falcom_marathon_live_mirror_writes_total{result="ok"} 4');
    });
    expect(write.mock.calls[3]?.[0][1]?.[0]).toBe('2026/01/01 12:00');
    expect(await registry.metrics()).toContain('falcom_marathon_live_mirror_last_success_timestamp_seconds 456');
    expect(onMirrorFailure).not.toHaveBeenCalled();
  });
});
