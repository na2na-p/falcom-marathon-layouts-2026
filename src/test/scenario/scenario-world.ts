import { readFileSync } from 'node:fs';

import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { vi } from 'vitest';

import type { LiveSchedulePublicationEntry } from '@/application/live-schedule-publisher';
import type { MasterCatalogResult } from '@/application/master-catalog-source';
import type { ReplicantName, ReplicantValues } from '@/application/replicant-access-contract';
import { createCurrentGameIdProjector } from '@/bundle/extension/current-game-id-projector';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import { createRecalculateScheduler, DEFAULT_RECALCULATE_INTERVAL_MS } from '@/bundle/extension/recalculate-scheduler';
import type { AckLike } from '@/bundle/extension/respond';
import { createRunScheduleViewProjector } from '@/bundle/extension/run-schedule-view-projector';
import { createTimerDisplayProjector } from '@/bundle/extension/timer-display-projector';
import { createWaitingScheduleViewProjector } from '@/bundle/extension/waiting-schedule-view-projector';
import type { WireServerAPILike } from '@/bundle/extension/wire';
import {
  registerHandlers,
} from '@/bundle/extension/wire';
import { appError } from '@/domain/shared/app-error';
import { err, ok } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { NOOP_APP_METRICS } from '@/infrastructure/metrics/app-metrics';
import type { ReplicantChangeSource } from '@/infrastructure/replicant/replicant-change-source';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';
import { RunReplicantRepository } from '@/infrastructure/replicant/run-replicant-repository';
import { buildWiringFromEnv, wireBgmFromEnv } from '@/test/helpers/extension-subsystem-wiring-mocks';
import type { NamedReplicantCells } from '@/test/named-replicant-store';
import { buildNamedReplicantCells, createNamedReplicantCells, createReplicantCell } from '@/test/named-replicant-store';
import { replicantSchemaDefaults } from '@/test/replicant-schema-defaults';

type Cell<T> = ReplicantValueStore<T> & ReplicantChangeSource<T>;
type Handler = (data: unknown, ack?: AckLike) => void | Promise<void>;

export type ScenarioWorld = Disposable & {
  readonly replicant: <Name extends ReplicantName>(name: Name) => Cell<ReplicantValues[Name]>;
  readonly send: (name: string, payload: unknown) => Promise<unknown>;
  readonly success: (name: string, payload: unknown) => Promise<void>;
  readonly errorCode: (name: string, payload: unknown) => Promise<string>;
  // eslint-disable-next-line functional/prefer-immutable-types -- テスト境界: 外部書込の記録を読む
  readonly mirrors: () => readonly (readonly LiveSchedulePublicationEntry[])[];
  readonly logs: () => readonly string[];
  readonly sentMessages: () => readonly string[];
  readonly advance: (ms: number) => Promise<void>;
  readonly setMaster: (next: MasterCatalogResult) => void;
  readonly restart: () => void;
  readonly failNextMaster: () => void;
  readonly setMirrorFailure: (fail: boolean) => void;
};

export const createScenarioWorld = (master: MasterCatalogResult): ScenarioWorld => {
  const ajv = new Ajv({ strict: false });
  addFormats(ajv);
  const cells: MutableRef<NamedReplicantCells> = {
    current: createNamedReplicantCells(structuredClone(replicantSchemaDefaults)),
  };
  const handlers: MutableRef<ReadonlyMap<string, Handler>> = {
    current: new Map(),
  };
  const violations: MutableRef<readonly string[]> = { current: [] };
  const logs: MutableRef<readonly string[]> = { current: [] };
  const sentMessages: MutableRef<readonly string[]> = { current: [] };
  const mirrors: MutableRef<readonly (readonly LiveSchedulePublicationEntry[])[]> = {
    current: [],
  };
  const clock = (): string => new Date().toISOString();
  const masterRef: MutableRef<MasterCatalogResult> = { current: master };
  const masterFailure: MutableRef<boolean> = {
    current: false,
  };
  const mirrorFailure: MutableRef<boolean> = {
    current: false,
  };

  const observeSchemas = (): void => {
    Object.entries(cells.current).forEach(([name, cell]) => {
      if (name === 'graphicsAssets') return;
      const schema: unknown = JSON.parse(readFileSync(`schemas/${name}.json`, 'utf8'));
      if (typeof schema !== 'object' || schema === null) throw new Error(`スキーマがありません: ${name}`);
      const validate = ajv.compile(schema);
      cell.on('change', (next: unknown) => {
        if (validate(next)) return;
        const message = `${name}: ${ajv.errorsText(validate.errors)}`;
        // eslint-disable-next-line functional/immutable-data -- 書込違反を終了時にも報告するため
        violations.current = [...violations.current, message];
        throw new Error(message);
      });
    });
  };
  observeSchemas();
  const replicant: ScenarioWorld['replicant'] = (name) => cells.current[name];
  const log = (message: string): void => {
    // eslint-disable-next-line functional/immutable-data -- テスト境界: ログ収集
    logs.current = [...logs.current, message];
  };
  const api: WireServerAPILike & {
    readonly sendMessage: (name: string) => void;
  } = {
    sendMessage: (name) => {
      // eslint-disable-next-line functional/immutable-data -- テスト境界: 送信メッセージの記録
      sentMessages.current = [...sentMessages.current, name];
    },
    Replicant: replicant,
    listenFor: (name, handler) => {
      // eslint-disable-next-line functional/immutable-data -- テスト境界: ハンドラー登録
      handlers.current = new Map(handlers.current).set(name, handler);
    },
    log: { info: log, warn: log },
  };
  const start = (): (() => void) => {
    const wiring = buildWiringFromEnv(api, {
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
      masterGateway: {
        fetchMaster: () => {
          if (masterFailure.current) {
            // eslint-disable-next-line functional/immutable-data -- テスト境界: 次回のみ失敗
            masterFailure.current = false;
            return Promise.resolve(err(appError('EXTERNAL', 'master unavailable')));
          }
          return Promise.resolve(ok(masterRef.current));
        },
      },
      liveMirrorGateway: {
        mirror: (entries) => {
          if (mirrorFailure.current) return Promise.resolve(err(appError('EXTERNAL', 'mirror unavailable')));
          // eslint-disable-next-line functional/immutable-data -- テスト境界: 外部書込の記録
          mirrors.current = [...mirrors.current, structuredClone(entries)];
          return Promise.resolve(ok('written' as const));
        },
      },
    });
    registerHandlers(api, wiring, NOOP_APP_METRICS);
    const bgm = wireBgmFromEnv(api, {
      librespotApiUrl: 'http://localhost:3678',
      pcmPipePath: '/tmp/bgm.pcm',
      pcmWsPort: 9091,
    }, { errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS });
    // 本番の起動処理は配線を受け取れず再利用できないため、
    // 複製との乖離に注意する。
    const live = replicant('liveSchedule');
    const active = replicant('activeRun');
    const runRepository = new RunReplicantRepository(active, NOOP_ERROR_REPORTER);
    const timer = createTimerDisplayProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      activeRunReplicant: active,
      liveScheduleReplicant: live,
      runRepository,
      timerDisplayReplicant: replicant('timerDisplay'),
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
      dateNow: clock,
    });
    const scheduler = createRecalculateScheduler({
      errorReporter: NOOP_ERROR_REPORTER,
      recalculateUseCase: wiring.recalculateScheduledStartTimeUseCase,
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
      dateNow: clock,
    });
    const current = createCurrentGameIdProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      liveScheduleReplicant: live,
      currentGameIdReplicant: replicant('currentGameId'),
    });
    const view = createRunScheduleViewProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      liveScheduleReplicant: live,
      runScheduleViewReplicant: replicant('runScheduleView'),
    });
    const waitingView = createWaitingScheduleViewProjector({
      gameCatalogReplicant: replicant('gameCatalog'),
      scheduleEndingReplicant: replicant('scheduleEnding'),
      errorReporter: NOOP_ERROR_REPORTER,
      liveScheduleReplicant: live,
      activeRunReplicant: active,
      waitingScheduleViewReplicant: replicant('waitingScheduleView'),
      logger: { warn: log },
    });
    timer.start();
    scheduler.start(DEFAULT_RECALCULATE_INTERVAL_MS);
    current.start();
    view.start();
    waitingView.start();
    return (): void => {
      waitingView.stop();
      view.stop();
      current.stop();
      scheduler.stop();
      timer.stop();
      bgm[Symbol.dispose]();
    };
  };
  const stop: MutableRef<() => void> = {
    current: start(),
  };
  const check = (): void => {
    if (violations.current.length > 0) throw new Error(violations.current.join('\n'));
  };
  const send = async (name: string, payload: unknown): Promise<unknown> => {
    const handler = handlers.current.get(name);
    if (handler === undefined) throw new Error(`未登録のメッセージ: ${name}`);
    const response: MutableRef<unknown> = { current: undefined };
    await handler(payload, (_err, result) => {
      // eslint-disable-next-line functional/immutable-data -- テスト境界: ack の受信
      response.current = result;
    });
    check();
    if (response.current === undefined) throw new Error(`ack がありません: ${name}`);
    return response.current;
  };
  const success = async (name: string, payload: unknown): Promise<void> => {
    const result = await send(name, payload);
    if (
      typeof result !== 'object' ||
      result === null ||
      !('success' in result) ||
      result.success !== true
    ) {
      throw new Error(`${name}: ${JSON.stringify(result)}`);
    }
  };
  const errorCode = async (name: string, payload: unknown): Promise<string> => {
    const result = await send(name, payload);
    if (
      typeof result !== 'object' ||
      result === null ||
      !('error' in result) ||
      typeof result.error !== 'object' ||
      result.error === null ||
      !('code' in result.error) ||
      typeof result.error.code !== 'string'
    )
      throw new Error(`エラー ack がありません: ${name}`);
    return result.error.code;
  };
  return {
    replicant,
    restart: (): void => {
      stop.current();
      const previous = cells.current;
      // eslint-disable-next-line functional/immutable-data -- 再起動前の購読と値の参照を切り離すため
      cells.current = buildNamedReplicantCells((name) => createReplicantCell<ReplicantValues[typeof name]>(
        name === 'graphicsAssets' ? replicantSchemaDefaults[name] : structuredClone(previous[name].value),
      ));
      observeSchemas();
      // eslint-disable-next-line functional/immutable-data -- テスト境界: 再起動後の配線
      handlers.current = new Map();
      // eslint-disable-next-line functional/immutable-data -- テスト境界: 再起動後の停止処理
      stop.current = start();
    },
    failNextMaster: (): void => {
      // eslint-disable-next-line functional/immutable-data -- テスト境界: 外部障害
      masterFailure.current = true;
    },
    setMirrorFailure: (fail): void => {
      // eslint-disable-next-line functional/immutable-data -- テスト境界: 外部障害
      mirrorFailure.current = fail;
    },
    setMaster: (next): void => {
      // eslint-disable-next-line functional/immutable-data -- テスト境界: シート更新を再現する
      masterRef.current = next;
    },
    send,
    success,
    errorCode,
    // eslint-disable-next-line functional/prefer-immutable-types -- テスト境界: 外部書込の記録を読む
    mirrors: (): readonly (readonly LiveSchedulePublicationEntry[])[] => mirrors.current,
    logs: (): readonly string[] => logs.current,
    sentMessages: (): readonly string[] => sentMessages.current,
    advance: async (ms: number): Promise<void> => {
      await vi.advanceTimersByTimeAsync(ms);
      check();
    },
    [Symbol.dispose]: (): void => {
      stop.current();
      check();
    },
  };
};
