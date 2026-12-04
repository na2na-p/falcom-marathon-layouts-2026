import { useEffect, useReducer } from 'react';

import type { MessageTransport } from '@/application/message-operation';
import type {
  MasterResetAllPayload,
  MasterStartAllPayload,
  RunnerEditPayload,
  RunnerFinishPayload,
  RunnerForfeitPayload,
  RunnerPauseResumePayload,
  RunnerStartPayload,
} from '@/application/runner-timing-contract';
import {
  masterResetAllMessage,
  masterStartAllMessage,
  runnerEditMessage,
  runnerFinishMessage,
  runnerForfeitMessage,
  runnerPauseResumeMessage,
  runnerStartMessage,
} from '@/application/runner-timing-contract';
import type { RunnerRowView } from '@/bundle/dashboard/sections/timer-control/build-runner-views';
import type { AppError } from '@/domain/shared/app-error';
import { appError, getUserMessage } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err } from '@/domain/shared/result';

type OperationTarget = {
  readonly gameId: string;
  readonly gameTitle: string;
  readonly performerName?: string;
  readonly operation: string;
};

export type TimerOperationAcknowledgement = OperationTarget &
  (
    | { readonly kind: 'pending' }
    | { readonly kind: 'success' }
    | { readonly kind: 'error'; readonly message: string }
  );

export type TimerFormReset = {
  readonly epoch: number;
  readonly adjustInput?: string;
};

type TimerCommandRequest = {
  readonly target: OperationTarget;
  readonly messageName: string;
  readonly send: () => Promise<Result<unknown, AppError>>;
  readonly formEpochPerformerId?: string;
  readonly adjustInput?: string;
};

type InFlightCommand = TimerCommandRequest & {
  readonly id: number;
  readonly execute: () => Promise<Result<unknown, AppError>>;
};

type TimerControlState = {
  readonly inFlight: InFlightCommand | undefined;
  readonly acknowledgement: TimerOperationAcknowledgement | undefined;
  readonly formResets: Readonly<Record<string, TimerFormReset>>;
  readonly nextId: number;
};

type TimerControlAction =
  | { readonly type: 'requested'; readonly command: TimerCommandRequest }
  | {
      readonly type: 'settled';
      readonly id: number;
      readonly result: Result<unknown, AppError>;
    };

const initialTimerControlState = (): TimerControlState => ({
  inFlight: undefined,
  acknowledgement: undefined,
  formResets: {},
  nextId: 1,
});

const safelySendMessage = async (
  sendRequest: () => Promise<Result<unknown, AppError>>,
  messageName: string,
): Promise<Result<unknown, AppError>> => {
  try {
    return await sendRequest();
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

type TimerCommandExecution = {
  readonly acknowledgement: TimerOperationAcknowledgement | undefined;
  readonly formResets: Readonly<Record<string, TimerFormReset>>;
  readonly operationInFlight: boolean;
  readonly sendMasterPlay: () => void;
  readonly sendMasterReset: () => void;
  readonly dispatchRunnerPlay: (performerId: string, status: RunnerRowView['status']) => void;
  readonly dispatchRunnerPause: (performerId: string) => void;
  readonly dispatchRunnerFinish: (performerId: string) => void;
  readonly dispatchRunnerForfeit: (performerId: string, reason: string) => void;
  readonly dispatchRunnerEditAdjust: (
    performerId: string, finishTimeSeconds: number, adjustInput: string,
  ) => void;
  readonly dispatchRunnerEditRevert: (performerId: string) => void;
};

export const useTimerCommandExecution = ({
  sendMessage, resolvedGameId, gameTitle, runners, noTarget,
}: {
  readonly sendMessage: MessageTransport;
  readonly resolvedGameId: string;
  readonly gameTitle: string;
  readonly runners: readonly RunnerRowView[];
  readonly noTarget: boolean;
}): TimerCommandExecution => {
  const reducer = (
    state: TimerControlState,
    action: TimerControlAction,
  ): TimerControlState => {
    if (action.type === 'requested') {
      if (state.inFlight !== undefined) return state;
      const inFlight: InFlightCommand = {
        ...action.command,
        id: state.nextId,
        execute: () =>
          safelySendMessage(
            action.command.send,
            action.command.messageName,
          ),
      };
      return {
        ...state,
        inFlight,
        acknowledgement: { ...action.command.target, kind: 'pending' },
        nextId: state.nextId + 1,
      };
    }

    if (state.inFlight?.id !== action.id) {
      return state;
    }
    const acknowledgement: TimerOperationAcknowledgement = action.result.success
      ? { ...state.inFlight.target, kind: 'success' }
      : {
          ...state.inFlight.target,
          kind: 'error',
          message: getUserMessage(action.result.error),
        };
    const formEpochPerformerId = state.inFlight.formEpochPerformerId;
    const formResets =
      action.result.success && formEpochPerformerId !== undefined
        ? {
            ...state.formResets,
            [formEpochPerformerId]: {
              epoch: (state.formResets[formEpochPerformerId]?.epoch ?? 0) + 1,
              ...(state.inFlight.adjustInput === undefined ? {} : { adjustInput: state.inFlight.adjustInput }),
            },
          }
        : state.formResets;
    return {
      ...state,
      inFlight: undefined,
      acknowledgement,
      formResets,
    };
  };

  const [state, dispatch] = useReducer(
    reducer,
    undefined,
    initialTimerControlState,
  );
  const inFlight = state.inFlight;

  useEffect(() => {
    if (inFlight === undefined) return;
    void inFlight.execute().then((result) => {
      dispatch({ type: 'settled', id: inFlight.id, result });
    });
  }, [inFlight]);

  const operationInFlight = state.inFlight !== undefined;
  const performerNameFor = (performerId: string): string =>
    runners.find((runner) => runner.id === performerId)?.displayName ??
    '未登録の走者';

  const sendMasterPlay = (): void => {
    if (noTarget) return;
    dispatch({
      type: 'requested',
      command: {
        target: {
          gameId: resolvedGameId,
          gameTitle,
          operation: '全員の計測開始／再開',
        },
        messageName: masterStartAllMessage.name,
        send: () => masterStartAllMessage.send(sendMessage, { gameId: resolvedGameId } satisfies MasterStartAllPayload),
      },
    });
  };

  const sendMasterReset = (): void => {
    if (noTarget) return;
    dispatch({
      type: 'requested',
      command: {
        target: {
          gameId: resolvedGameId,
          gameTitle,
          operation: '全員リセット',
        },
        messageName: masterResetAllMessage.name,
        send: () => masterResetAllMessage.send(sendMessage, { gameId: resolvedGameId } satisfies MasterResetAllPayload),
      },
    });
  };

  const dispatchRunnerPlay = (
    performerId: string,
    status: RunnerRowView['status'],
  ): void => {
    if (noTarget || performerId === '') return;
    const target = {
      gameId: resolvedGameId,
      gameTitle,
      performerName: performerNameFor(performerId),
      operation: status === 'paused' ? '計測再開' : '計測開始',
    };
    if (status === 'notStarted') {
      dispatch({
        type: 'requested',
        command: {
          target,
          messageName: runnerStartMessage.name,
          send: () => runnerStartMessage.send(sendMessage, {
            gameId: resolvedGameId,
            performerId,
          } satisfies RunnerStartPayload),
        },
      });
      return;
    }
    if (status === 'paused') {
      dispatch({
        type: 'requested',
        command: {
          target,
          messageName: runnerPauseResumeMessage.name,
          send: () => runnerPauseResumeMessage.send(sendMessage, {
            gameId: resolvedGameId,
            performerId,
            action: 'resume',
          } satisfies RunnerPauseResumePayload),
        },
      });
    }
  };

  const dispatchRunnerPause = (performerId: string): void => {
    if (noTarget || performerId === '') return;
    dispatch({
      type: 'requested',
      command: {
        target: {
          gameId: resolvedGameId,
          gameTitle,
          performerName: performerNameFor(performerId),
          operation: '一時停止',
        },
        messageName: runnerPauseResumeMessage.name,
        send: () => runnerPauseResumeMessage.send(sendMessage, {
          gameId: resolvedGameId,
          performerId,
          action: 'pause',
        } satisfies RunnerPauseResumePayload),
      },
    });
  };

  const dispatchRunnerFinish = (performerId: string): void => {
    if (noTarget || performerId === '') return;
    dispatch({
      type: 'requested',
      command: {
        target: {
          gameId: resolvedGameId,
          gameTitle,
          performerName: performerNameFor(performerId),
          operation: '完走を確定',
        },
        messageName: runnerFinishMessage.name,
        send: () => runnerFinishMessage.send(sendMessage, {
          gameId: resolvedGameId,
          performerId,
        } satisfies RunnerFinishPayload),
      },
    });
  };

  const dispatchRunnerForfeit = (
    performerId: string,
    reason: string,
  ): void => {
    if (noTarget || performerId === '') return;
    dispatch({
      type: 'requested',
      command: {
        target: {
          gameId: resolvedGameId,
          gameTitle,
          performerName: performerNameFor(performerId),
          operation: 'リタイア',
        },
        messageName: runnerForfeitMessage.name,
        send: () => runnerForfeitMessage.send(sendMessage, {
          gameId: resolvedGameId,
          performerId,
          reason,
        } satisfies RunnerForfeitPayload),
        formEpochPerformerId: performerId,
      },
    });
  };

  const dispatchRunnerEditAdjust = (
    performerId: string,
    finishTimeSeconds: number,
    adjustInput: string,
  ): void => {
    if (noTarget || performerId === '') return;
    dispatch({
      type: 'requested',
      command: {
        target: {
          gameId: resolvedGameId,
          gameTitle,
          performerName: performerNameFor(performerId),
          operation: 'タイムを修正',
        },
        messageName: runnerEditMessage.name,
        send: () => runnerEditMessage.send(sendMessage, {
          gameId: resolvedGameId,
          performerId,
          action: 'adjust',
          finishTimeSeconds,
        } satisfies RunnerEditPayload),
        formEpochPerformerId: performerId,
        adjustInput,
      },
    });
  };

  const dispatchRunnerEditRevert = (performerId: string): void => {
    if (noTarget || performerId === '') return;
    dispatch({
      type: 'requested',
      command: {
        target: {
          gameId: resolvedGameId,
          gameTitle,
          performerName: performerNameFor(performerId),
          operation: '確定を取り消して計測を再開',
        },
        messageName: runnerEditMessage.name,
        send: () => runnerEditMessage.send(sendMessage, {
          gameId: resolvedGameId,
          performerId,
          action: 'revert',
        } satisfies RunnerEditPayload),
        formEpochPerformerId: performerId,
      },
    });
  };

  return {
    acknowledgement: state.acknowledgement,
    formResets: state.formResets,
    operationInFlight,
    sendMasterPlay,
    sendMasterReset,
    dispatchRunnerPlay,
    dispatchRunnerPause,
    dispatchRunnerFinish,
    dispatchRunnerForfeit,
    dispatchRunnerEditAdjust,
    dispatchRunnerEditRevert,
  };
};
