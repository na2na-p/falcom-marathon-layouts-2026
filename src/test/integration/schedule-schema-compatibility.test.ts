import { readFileSync } from 'node:fs';

import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { describe, expect, it, vi } from 'vitest';

import { resolveWaitingEndingStart } from '@/application/resolve-waiting-ending-start';
import type { WaitingScheduleViewDTO } from '@/application/waiting-schedule-read-contract';
import { createRunScheduleViewProjector } from '@/bundle/extension/run-schedule-view-projector';
import { createWaitingScheduleViewProjector } from '@/bundle/extension/waiting-schedule-view-projector';
import { LiveSchedule, type LiveScheduleDTO } from '@/domain/progress/live-schedule';
import { isOk, type Result } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { LiveScheduleReplicantRepository } from '@/infrastructure/replicant/live-schedule-replicant-repository';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

const unwrap = <T, E>(result: Result<T, E>): T => {
  if (!isOk(result)) throw new Error(`テスト前提の生成に失敗: ${JSON.stringify(result.error)}`);
  return result.data;
};

const expectSchemaAccepts = (name: string, value: unknown): void => {
  const schema: unknown = JSON.parse(readFileSync(`schemas/${name}.json`, 'utf8'));
  if (typeof schema !== 'object' || schema === null) throw new Error(`不正なスキーマ: ${name}`);
  const ajv = new Ajv({ strict: false, allErrors: true });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  expect(validate(value), `${name}: ${JSON.stringify(validate.errors)}`).toBe(true);
};

const scheduleWrites = (schedule: LiveSchedule): readonly {
  readonly name: string;
  readonly value: unknown;
}[] => {
  const live: ReplicantValueStore<LiveScheduleDTO> = { value: undefined };
  unwrap(new LiveScheduleReplicantRepository(live, NOOP_ERROR_REPORTER).save(schedule));
  const source = { value: live.value, on: vi.fn(), off: vi.fn() };
  const frozen: ReplicantValueStore<LiveScheduleDTO> = { value: { entries: [] } };
  const waiting: ReplicantValueStore<WaitingScheduleViewDTO> = { value: undefined };
  using runProjector = createRunScheduleViewProjector({
    errorReporter: NOOP_ERROR_REPORTER,
    liveScheduleReplicant: source,
    runScheduleViewReplicant: frozen,
  });
  using waitingProjector = createWaitingScheduleViewProjector({
    errorReporter: NOOP_ERROR_REPORTER,
    liveScheduleReplicant: source,
    activeRunReplicant: { value: { run: null }, on: vi.fn(), off: vi.fn() },
    waitingScheduleViewReplicant: waiting,
    gameCatalogReplicant: { value: undefined, on: vi.fn(), off: vi.fn() },
    scheduleEndingReplicant: { value: undefined, on: vi.fn(), off: vi.fn() },
    logger: undefined,
  });
  runProjector.start();
  waitingProjector.start();
  return [
    { name: 'liveSchedule', value: live.value },
    { name: 'runScheduleView', value: frozen.value },
    { name: 'waitingScheduleView', value: waiting.value },
  ];
};

describe('予定の保存値と射影のスキーマ互換性', () => {
  it('開始予定を持たない旧待機予定も受理し、読取時に開始予定を補完する', () => {
    const persisted = {
      upcomingEntries: [],
      lastEntry: { gameId: 'last', startTime: '2026-06-21T11:00:00.000Z' },
    };
    expectSchemaAccepts('waitingScheduleView', persisted);
    const resolved = resolveWaitingEndingStart(persisted, { games: [{
      id: 'last', title: '最終ゲーム', estimateSeconds: 3600, defaultPrepSeconds: 0, performers: [],
    }] }, null);
    expect(resolved).toEqual({ ...persisted, endingStartTime: '2026-06-21T12:00:00.000Z' });
    expectSchemaAccepts('waitingScheduleView', resolved);
    expect(resolveWaitingEndingStart({ ...persisted, endingStartTime: null }, undefined, null))
      .toEqual({ ...persisted, endingStartTime: null });
  });

  describe.each(['liveSchedule', 'runScheduleView', 'waitingScheduleView'])(
    '%s のドメイン値との互換性',
    (name) => {
      it.each([-600, -1, 0])('準備時間 %i 秒の書込値を受理する', (seconds) => {
        const schedule = unwrap(LiveSchedule.create({
          entries: [{ gameId: 'game-1', status: 'current', prepTimeSeconds: seconds }],
        }));

        const write = scheduleWrites(schedule).find((entry) => entry.name === name);

        expectSchemaAccepts(name, write?.value);
      });
    },
  );

  it.each([
    '2026-06-21T10:00:00.000Z',
    '2026-06-21T19:00:00+09:00',
    '2026-06-21T10:00:00Z',
    '2026-06-21T19:00:00.123+09:00',
  ])('日時 %s を保持する保存値と両予定射影を受理する', (time) => {
    const schedule = unwrap(LiveSchedule.create({
      entries: [
        {
          gameId: 'game-1',
          status: 'finished',
          actualStartTime: time,
          completedAt: time,
          finalElapsedSeconds: 0,
          runnerResults: [{ performerId: 'p-1', finishTimeSeconds: 0 }],
        },
        {
          gameId: 'game-2',
          status: 'current',
          scheduledStartTime: time,
          overrideScheduledTime: time,
        },
      ],
    }));

    const writes = scheduleWrites(schedule);

    writes.forEach(({ name, value }) => {
      expectSchemaAccepts(name, value);
    });
  });
});
