import { describe, expect, it, vi } from 'vitest';

import { EditRunnerResultUseCase } from '@/application/edit-runner-result-use-case';
import { FinishRunnerUseCase } from '@/application/finish-runner-use-case';
import { ForfeitRunnerUseCase } from '@/application/forfeit-runner-use-case';
import type { ActiveRunDTO } from '@/application/run-observation-contract';
import {
  createRunnerEditHandler,
  createRunnerFinishHandler,
  createRunnerForfeitHandler,
} from '@/bundle/extension/handlers/runner';
import { createAckMock, lastAckResponse } from '@/bundle/extension/test-helpers';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import { ok } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { LiveScheduleReplicantRepository } from '@/infrastructure/replicant/live-schedule-replicant-repository';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';
import { RunReplicantRepository } from '@/infrastructure/replicant/run-replicant-repository';

const NOW = '2026-06-21T13:00:00.000Z';

const runnerMutationFixture = (terminated: boolean, closing: boolean): {
  readonly schedule: ReplicantValueStore<LiveScheduleDTO>;
  readonly handlers: Parameters<typeof createRunnerFinishHandler>[0] &
    Parameters<typeof createRunnerForfeitHandler>[0] & Parameters<typeof createRunnerEditHandler>[0];
} => {
  const active: ReplicantValueStore<ActiveRunDTO> = { value: { run: {
    gameId: 'g-1', anchor: { actualStartTime: NOW }, correctionOffsetSeconds: 0,
    runnerStates: [{ performerId: 'p-1', pausedAccumulationSeconds: 0,
      ...(terminated ? { status: 'finished', finishTimeSeconds: 30 } as const : { status: 'running' } as const),
    }],
  } } };
  const schedule: ReplicantValueStore<LiveScheduleDTO> = { value: { entries: [
    closing ? { gameId: 'g-1', status: 'closing', actualStartTime: NOW } : { gameId: 'g-1', status: 'current' },
  ] } };
  const deps = {
    runRepository: new RunReplicantRepository(active, NOOP_ERROR_REPORTER),
    liveScheduleRepository: new LiveScheduleReplicantRepository(schedule, NOOP_ERROR_REPORTER),
  };
  return {
    schedule,
    handlers: {
      errorReporter: NOOP_ERROR_REPORTER, now: (): string => NOW,
      runRepository: deps.runRepository,
      finishRunnerUseCase: new FinishRunnerUseCase(deps),
      forfeitRunnerUseCase: new ForfeitRunnerUseCase(deps),
      editRunnerResultUseCase: new EditRunnerResultUseCase(deps),
      recalculateScheduledStartTimeUseCase: { execute: vi.fn(() => Promise.resolve(ok({ warnings: [] }))) },
    },
  };
};

describe('走者操作の応答と実際の進行遷移', () => {
  it.each([
    { operation: '完走', createHandler: createRunnerFinishHandler, extra: {}, status: 'finished' },
    { operation: 'リタイア', createHandler: createRunnerForfeitHandler,
      extra: { reason: '機材トラブル' }, status: 'forfeit' },
  ])('$operation で closing へ遷移した操作だけ raceClosed を返す', async ({ createHandler, extra, status }) => {
    const fixture = runnerMutationFixture(false, false);
    const handler = createHandler(fixture.handlers);
    const ack = createAckMock();
    const payload = { gameId: 'g-1', performerId: 'p-1', ...extra };
    await handler(payload, ack.ack);
    expect(lastAckResponse(ack.spy)).toMatchObject({
      success: true, data: { gameId: 'g-1', performerId: 'p-1', status, raceClosed: true },
    });
    expect(fixture.schedule.value?.entries[0]?.status).toBe('closing');
    const resent = createAckMock();
    await handler(payload, resent.ack);
    expect(lastAckResponse(resent.spy)).toMatchObject({ success: true, data: { raceClosed: false } });
  });

  it('終端済み走者への再送で current が closing に収束した場合も実際の遷移を返す', async () => {
    const fixture = runnerMutationFixture(true, false);
    const ack = createAckMock();
    await createRunnerFinishHandler(fixture.handlers)({ gameId: 'g-1', performerId: 'p-1' }, ack.ack);
    expect(fixture.schedule.value?.entries[0]?.status).toBe('closing');
    expect(lastAckResponse(ack.spy)).toMatchObject({ success: true, data: { raceClosed: true } });
  });

  it('完走記録の修正と取り消しは closing への遷移を返さない', async () => {
    const fixture = runnerMutationFixture(true, true);
    const handler = createRunnerEditHandler(fixture.handlers);
    const ack = createAckMock();
    await handler({ gameId: 'g-1', performerId: 'p-1', action: 'adjust', finishTimeSeconds: 42 }, ack.ack);
    expect(lastAckResponse(ack.spy)).toMatchObject({ success: true, data: {
      status: 'finished', confirmed: true, finishSeconds: 42, raceClosed: false,
    } });
    const reverted = createAckMock();
    await handler({ gameId: 'g-1', performerId: 'p-1', action: 'revert' }, reverted.ack);
    expect(lastAckResponse(reverted.spy)).toMatchObject({ success: true, data: {
      status: 'running', confirmed: false, finishSeconds: null, raceClosed: false,
    } });
    expect(fixture.schedule.value?.entries[0]?.status).toBe('current');
  });
});
