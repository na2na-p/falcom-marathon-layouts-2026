
import { describe, expect, it, vi } from 'vitest';

import type { LiveSchedulePublisher } from '@/application/live-schedule-publisher';
import { masterImportMessage } from '@/application/master-catalog-import-contract';
import type { MasterCatalogSource } from '@/application/master-catalog-source';
import { scheduleGoToMessage, scheduleReorderMessage } from '@/application/schedule-operation-contract';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import type { AckLike } from '@/bundle/extension/respond';
import {
  createAckMock,
  lastAckErr,
  lastAckResponse,
  readAckResult,
} from '@/bundle/extension/test-helpers';
import type {
  WireServerAPILike,
} from '@/bundle/extension/wire';
import { registerHandlers } from '@/bundle/extension/wire';
import { appError } from '@/domain/shared/app-error';
import { err, isOk, ok } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { NOOP_APP_METRICS } from '@/infrastructure/metrics/app-metrics';
import { buildWiringFromEnv } from '@/test/helpers/extension-subsystem-wiring-mocks';
import { createNamedReplicantCells, createNamedReplicantDeclaration } from '@/test/named-replicant-store';

type HandlerEntry =
  Parameters<typeof registerHandlers>[1]['handlers'][number];

// Mock NodeCG ServerAPI:
// - Replicant<T>(name) は in-memory な ReplicantValueStore<T> を返す(value は undefined 初期)
// - listenFor(name, handler) は registry に記録(後で疎通検証可能)
// - log は no-op spy
type ListenForRecord = {
  readonly name: string;
  readonly handler: (data: unknown, ack?: AckLike) => void | Promise<void>;
};

// listenForCalls は wrapper object 経由で immutable に保つ(eslint-plugin-functional 対応)。
// .current への再代入も functional/immutable-data に引っかかるため、結局 mutation は避けられない。
// テスト境界として 1 箇所限定で eslint-disable する(NodeCG listenFor の observation 用)。
const createMockNodeCG = (): {
  readonly api: WireServerAPILike;
  readonly getListenForCalls: () => readonly ListenForRecord[];
} => {
  // 観察ログ用配列。配列への push を避けるため累積を都度新しい配列で保持する。
  // ref.current への再代入は functional/immutable-data に該当するため eslint-disable する。
  const ref: MutableRef<readonly ListenForRecord[]> = { current: [] };
  const api: WireServerAPILike = {
    Replicant: createNamedReplicantDeclaration(createNamedReplicantCells({})).declare,
    listenFor: (name, handler) => {
      // eslint-disable-next-line functional/immutable-data -- テスト境界: 観察ログ累積のため ref.current を非破壊更新
      ref.current = [...ref.current, { name, handler }];
    },
    log: {
      info: vi.fn(),
      warn: vi.fn(),
    },
  };
  return { api, getListenForCalls: () => ref.current };
};

const mockMasterGateway = (): MasterCatalogSource => ({
  fetchMaster: () =>
    Promise.resolve(
      err(
        appError(
          'EXTERNAL',
          'stub master gateway',
          new Error('gid=123456789 のマスタtab が見つかりません'),
        ),
      ),
    ),
});

const mockLiveMirrorGateway = (): LiveSchedulePublisher => ({
  mirror: () => Promise.resolve(ok('written' as const)),
});

const NOW_ISO = '2026-06-21T13:00:00.000Z';

describe('buildWiringFromEnv', () => {
  it('全 Message ハンドラを HandlerEntry として返す', () => {
    const { api } = createMockNodeCG();
    const result = buildWiringFromEnv(api, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
      masterGateway: mockMasterGateway(),
      liveMirrorGateway: mockLiveMirrorGateway(),
      now: () => NOW_ISO,
    });

    const names = result.handlers.map((h) => h.name);
    const expected = [
      'master:import', 'master:startAll', 'master:resetAll', 'infobar:set',
      'schedule:goTo', 'schedule:advanceFromClosing', 'schedule:insertBackup', 'schedule:returnBackup',
      'schedule:skip', 'schedule:reorder', 'schedule:overridePlan',
      'runner:start', 'runner:pauseResume', 'runner:finish', 'runner:forfeit', 'runner:edit',
      'layoutDisplay:set', 'qrCodes:set', 'performerAccount:set',
    ];
    expect(names).toEqual(expect.arrayContaining(expected));
    expect(names).toHaveLength(expected.length);
  });

  it('master:import の失敗 Result を ack で返す', async () => {
    const { api } = createMockNodeCG();
    const result = buildWiringFromEnv(api, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
      masterGateway: mockMasterGateway(),
      liveMirrorGateway: mockLiveMirrorGateway(),
      now: () => NOW_ISO,
    });
    const masterEntry = result.handlers.find(
      (h: HandlerEntry) => h.name === masterImportMessage.name,
    );
    expect(masterEntry).toBeDefined();
    if (masterEntry === undefined) throw new Error('unreachable');

    const { ack, spy } = createAckMock();
    await masterEntry.handler({ mode: 'diff' }, ack);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(lastAckErr(spy)).toBeNull();
    // master gateway がスタブで EXTERNAL を返すため Result.error が伝播する
    // (= ハンドラと UseCase が正しく結線されている証跡)。
    const resp = readAckResult(spy);
    expect(resp.success).toBe(false);
  });
});

describe('registerHandlers', () => {
  it('全 HandlerEntry を NodeCG.listenFor に登録する', () => {
    const { api, getListenForCalls } = createMockNodeCG();
    const wireResult = buildWiringFromEnv(api, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
      masterGateway: mockMasterGateway(),
      liveMirrorGateway: mockLiveMirrorGateway(),
      now: () => NOW_ISO,
    });

    registerHandlers(api, wireResult, NOOP_APP_METRICS);

    const calls = getListenForCalls();
    expect(calls).toHaveLength(wireResult.handlers.length);
    const registeredNames = calls.map((c) => c.name);
    expect(registeredNames).toEqual(wireResult.handlers.map((h) => h.name));
  });

  it('登録された listenFor 経由でも ack=Result が機能する(疎通)', async () => {
    const { api, getListenForCalls } = createMockNodeCG();
    const wireResult = buildWiringFromEnv(api, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
      masterGateway: mockMasterGateway(),
      liveMirrorGateway: mockLiveMirrorGateway(),
      now: () => NOW_ISO,
    });
    registerHandlers(api, wireResult, NOOP_APP_METRICS);

    const goToCall = getListenForCalls().find(
      (c) => c.name === scheduleGoToMessage.name,
    );
    if (goToCall === undefined) throw new Error('unreachable');

    const { ack, spy } = createAckMock();
    // 初期 Replicant は value=undefined → 各 Repository は空 schedule を返す。
    // commit=false (プレビュー) は LiveSchedule に対する pure な操作のみで終わる(再計算/ミラー無し)。
    await goToCall.handler({ target: 'next', commit: false }, ack);

    expect(spy).toHaveBeenCalledTimes(1);
    // 空 schedule で advanceToNext(false) は ok(空 schedule) を返すため成功となる。
    const result = readAckResult(spy);
    expect(isOk(result)).toBe(true);
  });

  // 操作履歴の出力先が分散しないよう、NodeCG logger に集約する。
  // 各 handler の ack 結果は NodeCG 標準 logger (log.info / log.warn) にも漏れなく流れる
  // (NodeCG dashboard の Logs panel + logs/ への persist で履歴閲覧を担保する)。
  it('ack 成功時に NodeCG log.info が message 名つきで発火する', async () => {
    const { api, getListenForCalls } = createMockNodeCG();
    const wireResult = buildWiringFromEnv(api, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
      masterGateway: mockMasterGateway(),
      liveMirrorGateway: mockLiveMirrorGateway(),
      now: () => NOW_ISO,
    });
    registerHandlers(api, wireResult, NOOP_APP_METRICS);

    const goToCall = getListenForCalls().find(
      (c) => c.name === scheduleGoToMessage.name,
    );
    if (goToCall === undefined) throw new Error('unreachable');
    const { ack } = createAckMock();
    await goToCall.handler({ target: 'next', commit: false }, ack);

    expect(api.log.info).toHaveBeenCalledWith(
      expect.stringContaining(scheduleGoToMessage.name),
    );
    expect(api.log.warn).not.toHaveBeenCalled();
  });

  it('LiveMirror 書出し失敗の log.warn に cause に包まれた元の原因が併記される', async () => {
    const { api, getListenForCalls } = createMockNodeCG();
    // リトライ後の message は回数しか伝えないため、名前付き範囲の不備など元の原因は cause に包まれて届く。
    const failingMirrorGateway: LiveSchedulePublisher = {
      mirror: () =>
        Promise.resolve(
          err(
            appError(
              'EXTERNAL',
              'ライブtab への書込に失敗しました(試行 3 回)',
              new Error('名前付き範囲「live_table_anchor」が見つかりません'),
            ),
          ),
        ),
    };
    const wireResult = buildWiringFromEnv(api, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
      masterGateway: mockMasterGateway(),
      liveMirrorGateway: failingMirrorGateway,
      now: () => NOW_ISO,
    });
    registerHandlers(api, wireResult, NOOP_APP_METRICS);

    const reorderCall = getListenForCalls().find(
      (c) => c.name === scheduleReorderMessage.name,
    );
    if (reorderCall === undefined) throw new Error('unreachable');
    const { ack } = createAckMock();
    // 空 schedule の並べ替えは成功して save され、その延長で best-effort mirror が走る。
    await reorderCall.handler({ orderedGameIds: [] }, ack);

    await vi.waitFor(() => {
      expect(api.log.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          '名前付き範囲「live_table_anchor」が見つかりません',
        ),
      );
    });
  });

  it('ack 失敗時に NodeCG log.warn が code + 説明つきで発火する', async () => {
    const { api, getListenForCalls } = createMockNodeCG();
    const wireResult = buildWiringFromEnv(api, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
      masterGateway: mockMasterGateway(),
      liveMirrorGateway: mockLiveMirrorGateway(),
      now: () => NOW_ISO,
    });
    registerHandlers(api, wireResult, NOOP_APP_METRICS);

    const masterCall = getListenForCalls().find(
      (c) => c.name === masterImportMessage.name,
    );
    if (masterCall === undefined) throw new Error('unreachable');
    const { ack } = createAckMock();
    // master gateway スタブが EXTERNAL を返す → ack Result.error が流れる経路。
    await masterCall.handler({ mode: 'diff' }, ack);

    expect(api.log.warn).toHaveBeenCalledWith(
      expect.stringContaining(masterImportMessage.name),
    );
    expect(api.log.warn).toHaveBeenCalledWith(
      expect.stringContaining('EXTERNAL'),
    );
    // 利用者向け message だけでは原因を追えないため、原因例外の message も併記する。
    expect(api.log.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        'cause: gid=123456789 のマスタtab が見つかりません',
      ),
    );
  });
});

describe('例外通知の配線', () => {
  it('握りつぶす例外を配線先へ一度通知し、通知が投げても ack を返す', async () => {
    const { api } = createMockNodeCG();
    const cause = new Error('gateway failed');
    const report = vi.fn(() => { throw new Error('report failed'); });
    const wired = buildWiringFromEnv(api, {
      masterGateway: { fetchMaster: () => Promise.reject(cause) },
      liveMirrorGateway: mockLiveMirrorGateway(),
      now: () => NOW_ISO,
      metrics: NOOP_APP_METRICS,
      errorReporter: { report },
    });
    const handler = wired.handlers.find((entry) => entry.name === masterImportMessage.name)?.handler;
    if (handler === undefined) throw new Error('ハンドラがありません');
    const { ack, spy } = createAckMock();
    await handler({ mode: 'diff' }, ack);
    expect(report).toHaveBeenCalledExactlyOnceWith(cause, 'master:import');
    expect(lastAckResponse(spy)).toMatchObject({ success: false, error: { code: 'INTERNAL' } });
  });
});
