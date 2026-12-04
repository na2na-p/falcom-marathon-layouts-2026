import { useCallback, useEffect, useMemo, useReducer } from 'react';

import type { MessageTransport } from '@/application/message-operation';
import type { TimerDisplayDTO } from '@/application/run-observation-contract';
import type {
  ProgressResult,
  ScheduleAdvanceFromClosingPayload,
  ScheduleGoToPayload,
  ScheduleInsertBackupPayload,
  ScheduleMutationResult,
  ScheduleOverridePlanPayload,
  ScheduleReorderPayload,
  ScheduleReturnBackupPayload,
  ScheduleSkipPayload,
} from '@/application/schedule-operation-contract';
import {
  scheduleAdvanceFromClosingMessage,
  scheduleGoToMessage,
  scheduleInsertBackupMessage,
  scheduleOverridePlanMessage,
  scheduleReorderMessage,
  scheduleReturnBackupMessage,
  scheduleSkipMessage,
} from '@/application/schedule-operation-contract';
import {
  decideScheduleOperation,
  type ScheduleExecutionRun,
  type ScheduleExecutionSnapshot,
  type ScheduleOperation,
  type ScheduleOperationDecision,
} from '@/bundle/dashboard/hooks/schedule-operation-guard';
import type { AckState } from '@/bundle/dashboard/lib/ack-state';
import { idleAck, pendingAck, settledAck } from '@/bundle/dashboard/lib/ack-state';
import { ScheduleEditSession } from '@/bundle/dashboard/lib/schedule-edit-session';
import {
  type PendingChange,
  type ScheduleProjection,
} from '@/bundle/dashboard/lib/schedule-projection';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err } from '@/domain/shared/result';

type ScheduleSenders = {
  readonly reorder: (
    payload: ScheduleReorderPayload,
  ) => Promise<Result<ScheduleMutationResult, AppError>>;
  readonly insertBackup: (
    payload: ScheduleInsertBackupPayload,
  ) => Promise<Result<ScheduleMutationResult, AppError>>;
  readonly skip: (
    payload: ScheduleSkipPayload,
  ) => Promise<Result<ScheduleMutationResult, AppError>>;
  readonly returnBackup: (
    payload: ScheduleReturnBackupPayload,
  ) => Promise<Result<ScheduleMutationResult, AppError>>;
  readonly advanceFromClosing: (
    payload: ScheduleAdvanceFromClosingPayload,
  ) => Promise<Result<ScheduleMutationResult, AppError>>;
  readonly goTo: (
    payload: ScheduleGoToPayload,
  ) => Promise<Result<ProgressResult, AppError>>;
  readonly overridePlan: (
    payload: ScheduleOverridePlanPayload,
  ) => Promise<Result<ScheduleMutationResult, AppError>>;
};

type ScheduleImmediateRequest =
  | {
      readonly kind: 'goTo';
      readonly payload: ScheduleGoToPayload;
    }
  | {
      readonly kind: 'overridePlan';
      readonly payload: ScheduleOverridePlanPayload;
    };

type ScheduleAckStates = {
  readonly reorder: AckState<ScheduleMutationResult>;
  readonly insertBackup: AckState<ScheduleMutationResult>;
  readonly skip: AckState<ScheduleMutationResult>;
  readonly returnBackup: AckState<ScheduleMutationResult>;
  readonly advanceFromClosing: AckState<ScheduleMutationResult>;
  readonly goTo: AckState<ProgressResult>;
  readonly overridePlan: AckState<ScheduleMutationResult>;
};

type UseScheduleProjectionResult = {
  readonly projection: ScheduleProjection;
  readonly pendingChanges: readonly PendingChange[];
  readonly enqueue: (change: PendingChange) => void;
  readonly commit: () => void;
  readonly discard: () => void;
  readonly canAdvance: boolean;
  readonly canEdit: boolean;
  readonly canDiscard: boolean;
  readonly canCommit: boolean;
  readonly commitBlockedReason: string | undefined;
  readonly hasPendingAdvance: boolean;
  readonly isApplying: boolean;
  readonly advanceInFlight: boolean;
  readonly immediateOperationInFlight: boolean;
  readonly acks: ScheduleAckStates;
  readonly getGuardDecision: (
    operation: ScheduleOperation,
  ) => ScheduleOperationDecision;
  readonly executeImmediate: (request: ScheduleImmediateRequest) => void;
};

type SettledAction =
  | {
      readonly type: 'settled';
      readonly id: number;
      readonly message: 'reorder';
      readonly result: Result<ScheduleMutationResult, AppError>;
    }
  | {
      readonly type: 'settled';
      readonly id: number;
      readonly message: 'insertBackup';
      readonly result: Result<ScheduleMutationResult, AppError>;
    }
  | {
      readonly type: 'settled';
      readonly id: number;
      readonly message: 'skip';
      readonly result: Result<ScheduleMutationResult, AppError>;
    }
  | { readonly type: 'settled'; readonly id: number; readonly message: 'returnBackup'; readonly result: Result<ScheduleMutationResult, AppError> }
  | {
      readonly type: 'settled';
      readonly id: number;
      readonly message: 'advanceFromClosing';
      readonly result: Result<ScheduleMutationResult, AppError>;
    }
  | {
      readonly type: 'settled';
      readonly id: number;
      readonly message: 'goTo';
      readonly result: Result<ProgressResult, AppError>;
    }
  | {
      readonly type: 'settled';
      readonly id: number;
      readonly message: 'overridePlan';
      readonly result: Result<ScheduleMutationResult, AppError>;
    };

type ScheduleMessage = SettledAction['message'];

type InFlightCommand = {
  readonly id: number;
  readonly message: ScheduleMessage;
  readonly execute: () => Promise<SettledAction>;
};

type ScheduleRun =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'applying';
      readonly inFlight: InFlightCommand;
    }
  | {
      readonly kind: 'immediate';
      readonly inFlight: InFlightCommand;
    };

type ScheduleState = {
  readonly editSession: ScheduleEditSession;
  readonly run: ScheduleRun;
  readonly acks: ScheduleAckStates;
  readonly nextId: number;
};

type ScheduleAction =
  | { readonly type: 'enqueue'; readonly change: PendingChange }
  | { readonly type: 'commit' }
  | { readonly type: 'discard' }
  | {
      readonly type: 'executeImmediate';
      readonly request: ScheduleImmediateRequest;
    }
  | SettledAction;

const initialAcks = (): ScheduleAckStates => ({
  reorder: idleAck<ScheduleMutationResult>(),
  insertBackup: idleAck<ScheduleMutationResult>(),
  skip: idleAck<ScheduleMutationResult>(),
  returnBackup: idleAck<ScheduleMutationResult>(),
  advanceFromClosing: idleAck<ScheduleMutationResult>(),
  goTo: idleAck<ProgressResult>(),
  overridePlan: idleAck<ScheduleMutationResult>(),
});

const initialState = (): ScheduleState => ({
  editSession: ScheduleEditSession.empty(),
  run: { kind: 'idle' },
  acks: initialAcks(),
  nextId: 1,
});

const safelyInvoke = async <T>(
  execute: () => Promise<Result<T, AppError>>,
  messageName: string,
): Promise<Result<T, AppError>> => {
  try {
    return await execute();
  } catch (cause) {
    return err(
      appError(
        'INTERNAL',
        `${messageName}: 想定外の例外が発生しました`,
        cause,
      ),
    );
  }
};

export const createScheduleSenders = (
  sendMessage: MessageTransport,
): ScheduleSenders => ({
  reorder: (payload) => safelyInvoke(
    () => scheduleReorderMessage.send(sendMessage, payload,
    ),
    scheduleReorderMessage.name,
  ),
  insertBackup: (payload) => safelyInvoke(
    () => scheduleInsertBackupMessage.send(sendMessage, payload,
    ),
    scheduleInsertBackupMessage.name,
  ),
  skip: (payload) => safelyInvoke(
    () => scheduleSkipMessage.send(sendMessage, payload,
    ),
    scheduleSkipMessage.name,
  ),
  returnBackup: (payload) => safelyInvoke(
    () => scheduleReturnBackupMessage.send(sendMessage, payload),
    scheduleReturnBackupMessage.name,
  ),
  advanceFromClosing: (payload) => safelyInvoke(
    () => scheduleAdvanceFromClosingMessage.send(sendMessage, payload,
    ),
    scheduleAdvanceFromClosingMessage.name,
  ),
  goTo: (payload) => safelyInvoke(
    () => scheduleGoToMessage.send(sendMessage, payload),
    scheduleGoToMessage.name,
  ),
  overridePlan: (payload) => safelyInvoke(
    () => scheduleOverridePlanMessage.send(sendMessage, payload,
    ),
    scheduleOverridePlanMessage.name,
  ),
});

const createChangeCommand = (
  id: number,
  change: PendingChange,
  senders: ScheduleSenders,
): InFlightCommand => {
  if (change.kind === 'reorder') {
    return {
      id,
      message: 'reorder',
      execute: async (): Promise<SettledAction> => ({
        type: 'settled',
        id,
        message: 'reorder',
        result: await safelyInvoke(
          () => senders.reorder({ orderedGameIds: change.orderedIds }),
          scheduleReorderMessage.name,
        ),
      }),
    };
  }
  if (change.kind === 'insertBackup') {
    return {
      id,
      message: 'insertBackup',
      execute: async (): Promise<SettledAction> => ({
        type: 'settled',
        id,
        message: 'insertBackup',
        result: await safelyInvoke(
          () => senders.insertBackup({
            gameId: change.gameId,
            position: change.position,
          }),
          scheduleInsertBackupMessage.name,
        ),
      }),
    };
  }
  if (change.kind === 'advance') {
    return {
      id,
      message: 'advanceFromClosing',
      execute: async (): Promise<SettledAction> => ({
        type: 'settled',
        id,
        message: 'advanceFromClosing',
        result: await safelyInvoke(
          () => senders.advanceFromClosing({ gameId: change.gameId }),
          scheduleAdvanceFromClosingMessage.name,
        ),
      }),
    };
  }
  if (change.kind === 'returnBackup') {
    return {
      id,
      message: 'returnBackup',
      execute: async (): Promise<SettledAction> => ({
        type: 'settled', id, message: 'returnBackup',
        result: await safelyInvoke(
          () => senders.returnBackup({ gameId: change.gameId }),
          scheduleReturnBackupMessage.name,
        ),
      }),
    };
  }
  const payload: ScheduleSkipPayload = change.undo
    ? { gameId: change.gameId, undo: true }
    : { gameId: change.gameId };
  return {
    id,
    message: 'skip',
    execute: async (): Promise<SettledAction> => ({
      type: 'settled',
      id,
      message: 'skip',
      result: await safelyInvoke(
        () => senders.skip(payload),
        scheduleSkipMessage.name,
      ),
    }),
  };
};

const createImmediateCommand = (
  id: number,
  request: ScheduleImmediateRequest,
  senders: ScheduleSenders,
): InFlightCommand => {
  if (request.kind === 'goTo') {
    return {
      id,
      message: 'goTo',
      execute: async (): Promise<SettledAction> => ({
        type: 'settled',
        id,
        message: 'goTo',
        result: await safelyInvoke(
          () => senders.goTo(request.payload),
          scheduleGoToMessage.name,
        ),
      }),
    };
  }
  return {
    id,
    message: 'overridePlan',
    execute: async (): Promise<SettledAction> => ({
      type: 'settled',
      id,
      message: 'overridePlan',
      result: await safelyInvoke(
        () => senders.overridePlan(request.payload),
        scheduleOverridePlanMessage.name,
      ),
    }),
  };
};

const pendingAcks = (
  acks: ScheduleAckStates,
  message: ScheduleMessage,
): ScheduleAckStates => {
  if (message === 'reorder') {
    return { ...acks, reorder: pendingAck<ScheduleMutationResult>() };
  }
  if (message === 'insertBackup') {
    return { ...acks, insertBackup: pendingAck<ScheduleMutationResult>() };
  }
  if (message === 'skip') {
    return { ...acks, skip: pendingAck<ScheduleMutationResult>() };
  }
  if (message === 'returnBackup') return { ...acks, returnBackup: pendingAck<ScheduleMutationResult>() };
  if (message === 'advanceFromClosing') {
    return {
      ...acks,
      advanceFromClosing: pendingAck<ScheduleMutationResult>(),
    };
  }
  if (message === 'goTo') {
    return { ...acks, goTo: pendingAck<ProgressResult>() };
  }
  return { ...acks, overridePlan: pendingAck<ScheduleMutationResult>() };
};

const settledAcks = (
  acks: ScheduleAckStates,
  action: SettledAction,
): ScheduleAckStates => {
  if (action.message === 'reorder') {
    return { ...acks, reorder: settledAck(action.result) };
  }
  if (action.message === 'insertBackup') {
    return { ...acks, insertBackup: settledAck(action.result) };
  }
  if (action.message === 'skip') {
    return { ...acks, skip: settledAck(action.result) };
  }
  if (action.message === 'returnBackup') return { ...acks, returnBackup: settledAck(action.result) };
  if (action.message === 'advanceFromClosing') {
    return { ...acks, advanceFromClosing: settledAck(action.result) };
  }
  if (action.message === 'goTo') {
    return { ...acks, goTo: settledAck(action.result) };
  }
  return { ...acks, overridePlan: settledAck(action.result) };
};

const executionRun = (run: ScheduleRun): ScheduleExecutionRun => {
  if (run.kind === 'idle') return { kind: 'idle' };
  if (run.kind === 'immediate') return { kind: 'immediate' };
  return {
    kind: 'applying',
    current: run.inFlight.message === 'advanceFromClosing'
      ? 'advance'
      : 'change',
  };
};

const snapshotFor = (
  state: ScheduleState,
  entries: readonly ProgressEntryDTO[],
  timerDisplay: TimerDisplayDTO | undefined,
): ScheduleExecutionSnapshot => ({
  entries,
  timerDisplay,
  pendingChanges: state.editSession.pendingChanges,
  run: executionRun(state.run),
});

const immediateOperation = (
  request: ScheduleImmediateRequest,
): Extract<ScheduleOperation, { readonly kind: 'goTo' | 'override' }> =>
  request.kind === 'goTo'
    ? { kind: 'goTo', target: request.payload.target }
    : { kind: 'override', gameId: request.payload.gameId };

const enqueueOperation = (change: PendingChange): ScheduleOperation =>
  change.kind === 'advance'
    ? { kind: 'prepareAdvance', gameId: change.gameId }
    : { kind: 'edit' };

const inFlightFor = (run: ScheduleRun): InFlightCommand | undefined =>
  run.kind === 'idle' ? undefined : run.inFlight;

export const useScheduleProjection = (
  entries: readonly ProgressEntryDTO[],
  senders: ScheduleSenders,
  timerDisplay?: TimerDisplayDTO,
): UseScheduleProjectionResult => {
  const reducer = (
    state: ScheduleState,
    action: ScheduleAction,
  ): ScheduleState => {
    const snapshot = snapshotFor(state, entries, timerDisplay);

    if (action.type === 'enqueue') {
      if (!decideScheduleOperation(snapshot, enqueueOperation(action.change)).allowed) {
        return state;
      }
      return {
        ...state,
        editSession: state.editSession.enqueue(action.change),
      };
    }

    if (action.type === 'discard') {
      if (!decideScheduleOperation(snapshot, { kind: 'discard' }).allowed) {
        return state;
      }
      if (state.editSession.pendingChanges.length === 0) return state;
      return { ...state, editSession: ScheduleEditSession.empty() };
    }

    if (action.type === 'commit') {
      if (!decideScheduleOperation(snapshot, { kind: 'commit' }).allowed) {
        return state;
      }
      const current = state.editSession.pendingChanges[0];
      if (current === undefined) return state;
      const inFlight = createChangeCommand(state.nextId, current, senders);
      return {
        ...state,
        run: {
          kind: 'applying',
          inFlight,
        },
        acks: pendingAcks(state.acks, inFlight.message),
        nextId: state.nextId + 1,
      };
    }

    if (action.type === 'executeImmediate') {
      if (!decideScheduleOperation(snapshot, immediateOperation(action.request)).allowed) {
        return state;
      }
      const inFlight = createImmediateCommand(
        state.nextId,
        action.request,
        senders,
      );
      return {
        ...state,
        run: { kind: 'immediate', inFlight },
        acks: pendingAcks(state.acks, inFlight.message),
        nextId: state.nextId + 1,
      };
    }

    if (
      state.run.kind === 'idle' ||
      state.run.inFlight.id !== action.id
    ) {
      return state;
    }

    const acks = settledAcks(state.acks, action);
    if (state.run.kind === 'immediate') {
      return { ...state, run: { kind: 'idle' }, acks };
    }
    if (!action.result.success) {
      return {
        ...state,
        run: { kind: 'idle' },
        acks,
      };
    }

    const editSession = state.editSession.acknowledge();
    const remaining = editSession.pendingChanges;
    if (remaining.length === 0) {
      return {
        ...state,
        editSession,
        run: { kind: 'idle' },
        acks,
      };
    }

    const stateAfterAck = { ...state, editSession, acks };
    const canContinue = decideScheduleOperation(
      snapshotFor(stateAfterAck, entries, timerDisplay),
      { kind: 'commit', owner: 'apply' },
    ).allowed;
    if (!canContinue) {
      return {
        ...stateAfterAck,
        run: { kind: 'idle' },
      };
    }

    const next = remaining[0];
    if (next === undefined) return stateAfterAck;
    const inFlight = createChangeCommand(state.nextId, next, senders);
    return {
      ...stateAfterAck,
      run: { kind: 'applying', inFlight },
      acks: pendingAcks(acks, inFlight.message),
      nextId: state.nextId + 1,
    };
  };

  const [state, dispatch] = useReducer(reducer, undefined, initialState);
  const inFlight = inFlightFor(state.run);

  useEffect(() => {
    if (inFlight === undefined) return;
    void inFlight.execute().then((action) => {
      dispatch(action);
    });
  }, [inFlight]);

  const projection = useMemo(
    () => state.editSession.project(entries),
    [entries, state.editSession],
  );
  const enqueue = useCallback((change: PendingChange): void => {
    dispatch({ type: 'enqueue', change });
  }, []);
  const commit = useCallback((): void => {
    dispatch({ type: 'commit' });
  }, []);
  const discard = useCallback((): void => {
    dispatch({ type: 'discard' });
  }, []);
  const executeImmediate = useCallback((request: ScheduleImmediateRequest): void => {
    dispatch({ type: 'executeImmediate', request });
  }, []);

  const snapshot = snapshotFor(state, entries, timerDisplay);
  const getGuardDecision = useCallback(
    (operation: ScheduleOperation): ScheduleOperationDecision =>
      decideScheduleOperation(snapshot, operation),
    [snapshot],
  );
  const liveClosing = entries.find((entry) => entry.status === 'closing');
  const canEdit = decideScheduleOperation(snapshot, { kind: 'edit' }).allowed;
  const advanceDecision = liveClosing === undefined
    ? { allowed: false }
    : decideScheduleOperation(snapshot, {
      kind: 'prepareAdvance',
      gameId: liveClosing.gameId,
    });
  const commitDecision = decideScheduleOperation(snapshot, { kind: 'commit' });
  const discardDecision = decideScheduleOperation(snapshot, { kind: 'discard' });
  const isApplying = state.run.kind === 'applying';
  const advanceInFlight = state.run.kind === 'applying' &&
    state.run.inFlight.message === 'advanceFromClosing';

  return {
    projection,
    pendingChanges: state.editSession.pendingChanges,
    enqueue,
    commit,
    discard,
    canAdvance: advanceDecision.allowed,
    canEdit,
    canDiscard: discardDecision.allowed,
    canCommit: commitDecision.allowed,
    commitBlockedReason: state.editSession.pendingChanges.length > 0 && !commitDecision.allowed
      ? commitDecision.reason
      : undefined,
    hasPendingAdvance: state.editSession.pendingChanges.some(
      (change) => change.kind === 'advance',
    ),
    isApplying,
    advanceInFlight,
    immediateOperationInFlight: state.run.kind === 'immediate',
    acks: state.acks,
    getGuardDecision,
    executeImmediate,
  };
};
