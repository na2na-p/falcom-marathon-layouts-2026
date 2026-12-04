import { once } from 'node:events';
import * as http from 'node:http';

import { Registry } from '@prometheus-io/client';
import type { Mock } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ReplicantValues } from '@/application/replicant-access-contract';
import { DisposableStack } from '@/bundle/extension/disposable-stack';
import { runExtension } from '@/bundle/extension/index';
import { wireMetricsFromEnv } from '@/bundle/extension/metrics';
import type { AckLike } from '@/bundle/extension/respond';
import { Game } from '@/domain/game/game';
import { createSheetsValuesWriter } from '@/infrastructure/live-mirror/google-sheets-live-mirror-gateway';
import type { SheetWriter } from '@/infrastructure/live-mirror/live-mirror-gateway';
import { createAppMetrics } from '@/infrastructure/metrics/app-metrics';
import type { NamedReplicantDeclaration } from '@/test/named-replicant-store';
import { createNamedReplicantCells, createNamedReplicantDeclaration } from '@/test/named-replicant-store';

vi.mock('node:http', { spy: true });
vi.mock('@/bundle/extension/metrics', { spy: true });
vi.mock('@/infrastructure/live-mirror/google-sheets-live-mirror-gateway', { spy: true });

type MockNodeCG = {
  readonly api: {
    readonly log: {
      readonly info: Mock;
      readonly warn: Mock;
    };
    readonly Replicant: Parameters<typeof runExtension>[0]['Replicant'];
    readonly listenFor: (
      messageName: string,
      handlerFunc: (data: unknown, ack?: AckLike) => void | Promise<void>,
    ) => void;
    // crawler opt-out の webserver 配線。runExtension が 3 経路を登録することを観測する。
    readonly mount: Mock;
  };
  readonly getLiveScheduleOnSpy: () => Mock;
  readonly getActiveRunOnSpy: () => Mock;
  readonly getActiveRunOffSpy: () => Mock;
  readonly getLiveScheduleOffSpy: () => Mock;
  readonly getMountSpy: () => Mock;
  readonly getReplicant: NamedReplicantDeclaration['read'];
  readonly getReplicantSpy: () => Mock;
};

const createMockNodeCG = (
  { initialReplicantValues = {} }: { readonly initialReplicantValues?: Partial<ReplicantValues> } = {},
): MockNodeCG => {
  const cells = createNamedReplicantCells(initialReplicantValues);
  const declaration = createNamedReplicantDeclaration(cells);
  const mountSpy = vi.fn();

  return {
    api: {
      log: {
        info: vi.fn(),
        warn: vi.fn(),
        },
      Replicant: declaration.declare,
      listenFor: vi.fn(),
      mount: mountSpy,
    },
    getLiveScheduleOnSpy: () => cells.liveSchedule.on,
    getActiveRunOnSpy: () => cells.activeRun.on,
    getActiveRunOffSpy: () => cells.activeRun.off,
    getLiveScheduleOffSpy: () => cells.liveSchedule.off,
    getMountSpy: () => mountSpy,
    getReplicant: declaration.read,
    getReplicantSpy: () => declaration.calls,
  };
};

const createStartupGame = (id: string): ReturnType<Game['toSnapshot']> => {
  const result = Game.create({
    id, title: `ゲーム${id}`, estimateSeconds: 60, defaultPrepSeconds: 0,
    performers: [{ id: `runner-${id}`, displayName: '走者A', role: 'runner' }],
  });
  if (!result.success) throw new Error(result.error.message);
  return result.data.toSnapshot();
};

describe('extension の起動と解放', () => {
  beforeEach(() => {
    // timer-display-projector と recalculate-scheduler が globalThis.setInterval を呼ぶため fake
    // timers で捕捉する(current-game-id-projector / run-schedule-view-projector は Replicant.on の
    // change 駆動で timers とは無関係だが本ブロックで統一する)。
    vi.useFakeTimers();
    vi.stubEnv('METRICS_PORT', undefined);
    vi.stubEnv('SENTRY_DSN', '');
    vi.mocked(http.createServer).mockClear();
    vi.mocked(createSheetsValuesWriter).mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it.each([
    { configured: true, delayed: false, blocked: false },
    { configured: true, delayed: true, blocked: false },
    { configured: true, delayed: true, blocked: true },
    { configured: false, delayed: true, blocked: false },
  ])('定期再計算と操作は設定済みのシートへ差分を公開し、未設定なら一度だけ警告する: %j', async ({
    configured, delayed, blocked,
  }) => {
    vi.setSystemTime(new Date('2026-01-01T03:10:00Z'));
    vi.stubEnv('LIVE_SHEETS_SPREADSHEET_ID', configured ? 'test-sheet' : undefined);
    vi.stubEnv('LIVE_SHEETS_TAB_GID', '1');
    const registry = new Registry();
    using metrics = createAppMetrics(registry, { schedule: () => [], timer: () => '', spotify: () => undefined });
    if (!configured) vi.mocked(wireMetricsFromEnv).mockReturnValueOnce(metrics);
    const firstWrite = Promise.withResolvers<undefined>();
    const writer = vi.fn<SheetWriter>().mockResolvedValue(undefined);
    if (blocked) writer.mockReturnValueOnce(firstWrite.promise);
    vi.mocked(createSheetsValuesWriter).mockReturnValue(writer);
    const createServer = vi.mocked(http.createServer);
    const mock = createMockNodeCG({ initialReplicantValues: {
      liveSchedule: { entries: delayed ? [
        { gameId: 'a', status: 'current', scheduledStartTime: '2026-01-01T03:00:00Z' },
        { gameId: 'b', status: 'scheduled', prepTimeSeconds: 0 },
      ] : [] },
      gameCatalog: { games: ['a', 'b'].map(createStartupGame) },
      activeRun: { run: { gameId: 'a', anchor: { actualStartTime: '2026-01-01T03:00:00Z' },
        correctionOffsetSeconds: 0,
        runnerStates: [{ performerId: 'runner-a', status: 'running', pausedAccumulationSeconds: 0 }],
      } },
    } });
    using stack = runExtension(mock.api);
    expect(stack).toBeInstanceOf(DisposableStack);
    expect(createServer).not.toHaveBeenCalled();
    expect(writer).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(writer).toHaveBeenCalledTimes(configured ? 1 : 0);
    if (configured && delayed) expect(writer.mock.calls[0]?.[0][2]?.[0]).toBe('2026/01/01 12:10');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(writer).toHaveBeenCalledTimes(configured ? 1 : 0);
    if (delayed) expect(mock.getReplicant('liveSchedule').value).toMatchObject({ entries: [
      { gameId: 'a' }, { gameId: 'b', scheduledStartTime: '2026-01-01T03:10:20.000Z' },
    ] });
    if (delayed) {
      const handler = vi.mocked(mock.api.listenFor).mock.calls.find(([name]) => name === 'schedule:reorder')?.[1];
      if (handler === undefined) throw new Error('並べ替えのハンドラがありません');
      const ack = vi.fn<AckLike>();
      await handler({ orderedGameIds: ['a', 'b'] }, ack);
      expect(ack).toHaveBeenCalledWith(null, { success: true, data: {
        affectedGameId: null, recalculated: true, mirrored: true,
      } });
      await vi.advanceTimersByTimeAsync(0);
      expect(writer).toHaveBeenCalledTimes(configured ? 1 : 0);
    }
    if (blocked) firstWrite.reject(new Error('書込失敗'));
    await vi.advanceTimersByTimeAsync(40_000);
    expect(writer).toHaveBeenCalledTimes(configured ? blocked ? 3 : delayed ? 2 : 1 : 0);
    if (configured && delayed) expect(writer.mock.calls[blocked ? 2 : 1]?.[0][2]?.[0]).toBe('2026/01/01 12:11');
    if (!configured) {
      expect.soft(mock.api.log.warn).toHaveBeenCalledExactlyOnceWith(
        'live mirror gateway 未設定(LIVE_SHEETS_SPREADSHEET_ID/credentials を確認)',
      );
      expect.soft(createSheetsValuesWriter).not.toHaveBeenCalled();
      expect.soft(await registry.metrics()).not.toMatch(/^falcom_marathon_live_mirror_.*[ {]/mu);
    }
  });

  it.each(['', 'abc', '-1', '65536', '1.5', '9090'])('不正な METRICS_PORT=%s は warn を出して無効にする', (port) => {
    vi.stubEnv('METRICS_PORT', port);
    const mock = createMockNodeCG();
    using stack = runExtension(mock.api);
    expect(stack).toBeInstanceOf(DisposableStack);
    expect(mock.api.log.warn).toHaveBeenCalledWith(expect.stringContaining('METRICS_PORT'));
  });

  it('メトリクスの待受失敗が extension の起動や購読を壊さない', () => {
    vi.stubEnv('METRICS_PORT', '9464');
    const listen = vi.spyOn(http.Server.prototype, 'listen').mockReturnThis();
    const mock = createMockNodeCG();
    using stack = runExtension(mock.api);
    const server: unknown = vi.mocked(http.createServer).mock.results[0]?.value;
    if (!(server instanceof http.Server)) throw new Error('メトリクスサーバがありません');
    expect(() => { server.emit('error', new Error('listen EADDRINUSE')); }).not.toThrow();
    expect(mock.api.log.warn).toHaveBeenCalledWith(expect.stringContaining('EADDRINUSE'));
    mock.getReplicant('liveSchedule').emit({ entries: [{ gameId: 'game-1', status: 'current' }] });
    expect(mock.getReplicant('currentGameId').value).toEqual({ gameId: 'game-1' });
    expect(stack).toBeInstanceOf(DisposableStack);
    listen.mockRestore();
  });

  it('METRICS_PORT を別サーバへ配線し、stack の破棄で閉じる', async () => {
    vi.useRealTimers();
    vi.stubEnv('METRICS_PORT', '0');
    vi.stubEnv('APP_VERSION', '2026.1114.0');
    const mock = createMockNodeCG();
    const createServer = vi.mocked(http.createServer);
    using stack = runExtension(mock.api);
    const server: unknown = createServer.mock.results[0]?.value;
    if (!(server instanceof http.Server)) throw new Error('メトリクスサーバが起動していません');
    if (!server.listening) await once(server, 'listening');
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('TCP ポートがありません');
    const response = await fetch(`http://127.0.0.1:${address.port}/metrics`);
    const body = await response.text();
    expect(body).toContain('falcom_marathon_extension_info{version="2026.1114.0"} 1');
    expect(body).toContain('falcom_marathon_bgm_configured 0');
    expect(body).toContain('falcom_marathon_schedule_entries{status="scheduled"} 0');
    expect(body).not.toMatch(/^falcom_marathon_master_import_last_success_timestamp_seconds /mu);
    expect(mock.getMountSpy()).toHaveBeenCalledTimes(3);
    const closed = once(server, 'close');
    stack.dispose();
    await closed;
    expect(server.listening).toBe(false);
  });

  it('起動ごとに非永続の graphicsAssets と Sentry 設定を全置換し、過去値を残さない', () => {
    vi.stubEnv('SENTRY_FRONTEND_DSN', 'https://public@example.invalid/1');
    vi.stubEnv('SENTRY_ENVIRONMENT', 'staging');
    vi.stubEnv('APP_VERSION', 'test-release');
    vi.stubEnv('GRAPHICS_EVENT_LOGO_URL', ' https://cdn.example.test/event-logo.png ');
    vi.stubEnv('GRAPHICS_RUNNER_ICON_URL', 'relative-runner.png');
    vi.stubEnv('GRAPHICS_COMMENTATOR_ICON_URL', 'ftp://cdn.example.test/commentator.png');
    vi.stubEnv('GRAPHICS_BGM_ICON_URL', 'https://user:pass@cdn.example.test/bgm.png');
    const mock = createMockNodeCG({
      initialReplicantValues: {
        graphicsAssets: {
          eventLogoUrl: 'https://stale.example.test/event.png',
          runnerIconUrl: 'https://stale.example.test/runner.png',
          commentatorIconUrl: 'https://stale.example.test/commentator.png',
          bgmIconUrl: 'https://stale.example.test/bgm.png',
        },
      },
    });

    const firstStartup = runExtension(
      mock.api,
    );
    expect(mock.getReplicantSpy()).toHaveBeenCalledWith('sentryClientConfig', { persistent: false });
    expect(mock.getReplicant('sentryClientConfig').value).toStrictEqual({
      dsn: 'https://public@example.invalid/1', environment: 'staging', release: 'test-release',
    });
    expect(mock.getReplicantSpy()).toHaveBeenCalledWith('graphicsAssets', {
      persistent: false,
    });
    expect(mock.getReplicant('graphicsAssets').value).toStrictEqual({
      eventLogoUrl: 'https://cdn.example.test/event-logo.png',
      runnerIconUrl: undefined,
      commentatorIconUrl: undefined,
      bgmIconUrl: undefined,
    });

    vi.stubEnv('SENTRY_FRONTEND_DSN', undefined);
    vi.stubEnv('SENTRY_ENVIRONMENT', undefined);
    vi.stubEnv('APP_VERSION', undefined);
    vi.stubEnv('GRAPHICS_EVENT_LOGO_URL', '');
    vi.stubEnv('GRAPHICS_RUNNER_ICON_URL', 'https://cdn.example.test/runner.png');
    vi.stubEnv('GRAPHICS_COMMENTATOR_ICON_URL', 'mailto:commentator@example.test');
    vi.stubEnv('GRAPHICS_BGM_ICON_URL', '');

    const secondStartup = runExtension(
      mock.api,
    );
    expect(mock.getReplicant('graphicsAssets').value).toStrictEqual({
      eventLogoUrl: undefined,
      runnerIconUrl: 'https://cdn.example.test/runner.png',
      commentatorIconUrl: undefined,
      bgmIconUrl: undefined,
    });

    expect(mock.getReplicant('sentryClientConfig').value).toStrictEqual({ dsn: '', environment: '', release: '' });
    secondStartup.dispose();
    firstStartup.dispose();
  });

  it('DisposableStack を返し、起動直後に setInterval(2 本)+ Replicant.on(change, 6 本) が登録される', () => {
    const mock = createMockNodeCG();
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');

    const stack = runExtension(mock.api);
    expect(stack).toBeInstanceOf(DisposableStack);

    // timer-display-projector (1000ms) + recalculate-scheduler (10000ms) で 2 本の setInterval。
    expect(setIntervalSpy).toHaveBeenCalledTimes(2);
    const intervals = setIntervalSpy.mock.calls.map((call) => call[1]);
    expect(intervals).toContain(1000);
    expect(intervals).toContain(10_000);

    expect(mock.getLiveScheduleOnSpy()).toHaveBeenCalledTimes(4);
    expect(mock.getActiveRunOnSpy()).toHaveBeenCalledTimes(2);
    expect(mock.getReplicant('waitingScheduleView').value).toEqual({
      upcomingEntries: [], lastEntry: null, endingStartTime: null,
    });
    expect(mock.getLiveScheduleOnSpy()).toHaveBeenCalledWith(
      'change',
      expect.any(Function),
    );

    // 解放経路の確認に備えて即時 dispose してリーク残骸を残さない。
    stack.dispose();
  });

  it('crawler opt-out の 3 経路(robots.txt / tdmrep.json / ai.txt)が mount 登録される', () => {
    const mock = createMockNodeCG();

    const stack = runExtension(
      mock.api,
    );

    expect(mock.getMountSpy()).toHaveBeenCalledTimes(3);
    // mock.calls は any[][] のため、path/handler は unknown 経由で取り出す。
    const paths = mock
      .getMountSpy()
      .mock.calls.map((call): unknown => call[0]);
    expect(paths).toStrictEqual([
      '/robots.txt',
      '/.well-known/tdmrep.json',
      '/ai.txt',
    ]);
    // 各経路にハンドラ(関数)が併せて渡される。
    mock.getMountSpy().mock.calls.forEach((call) => {
      const handler: unknown = call[1];
      expect(handler).toBeTypeOf('function');
    });

    stack.dispose();
  });

  it('stack.dispose() で全タイマーと両入力の購読を起動の逆順に解放する', () => {
    const mock = createMockNodeCG();
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');

    const stack = runExtension(mock.api);
    expect(setIntervalSpy).toHaveBeenCalledTimes(2);
    expect(clearIntervalSpy).not.toHaveBeenCalled();
    expect(mock.getLiveScheduleOffSpy()).not.toHaveBeenCalled();

    stack.dispose();

    // 2 本の setInterval ハンドルが全て解放される。
    expect(clearIntervalSpy).toHaveBeenCalledTimes(2);
    expect(mock.getLiveScheduleOffSpy()).toHaveBeenCalledTimes(4);
    expect(mock.getActiveRunOffSpy()).toHaveBeenCalledTimes(2);
    expect(mock.getLiveScheduleOffSpy()).toHaveBeenCalledWith(
      'change',
      expect.any(Function),
    );
    // on で登録した各ハンドラが漏れなく off される(順不同・mock.calls は any[][] のため unknown 経由)。
    const registered: readonly unknown[] = mock
      .getLiveScheduleOnSpy()
      .mock.calls.map((call): unknown => call[1]);
    const unregistered: readonly unknown[] = mock
      .getLiveScheduleOffSpy()
      .mock.calls.map((call): unknown => call[1]);
    expect(new Set(unregistered)).toEqual(new Set(registered));
    expect(unregistered).toEqual(registered.toReversed());
    expect(mock.getActiveRunOffSpy().mock.calls).toEqual(mock.getActiveRunOnSpy().mock.calls.toReversed());
  });

  it('using スコープを抜けると stack の Symbol.dispose 経由で全 component が解放される', () => {
    const mock = createMockNodeCG();
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');

    // using 宣言で stack 自体を自動 dispose 対象にする(extension 利用側で TypeScript 5.2+ の
    // explicit resource management を活用できる経路の検証)。
    {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- using 宣言の対象は構文上必要だが本体で参照しない(ブロック退出時の自動 dispose 検証用)
      using _stack = runExtension(mock.api);
      expect(clearIntervalSpy).not.toHaveBeenCalled();
      expect(mock.getLiveScheduleOffSpy()).not.toHaveBeenCalled();
    }
    // ブロック退出時に stack の Symbol.dispose が走り、全 component の stop が呼ばれる。
    expect(clearIntervalSpy).toHaveBeenCalledTimes(2);
    expect(mock.getLiveScheduleOffSpy()).toHaveBeenCalledTimes(4);
    expect(mock.getActiveRunOffSpy()).toHaveBeenCalledTimes(2);
  });
});
