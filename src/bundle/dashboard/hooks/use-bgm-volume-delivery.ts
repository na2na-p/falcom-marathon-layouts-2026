import { useCallback, useEffect, useEffectEvent, useReducer } from 'react';

import type { BgmApplied } from '@/application/bgm-control-contract';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

type VolumeResult = Result<BgmApplied, AppError>;

type VolumeRequest = {
  readonly value: number;
  readonly report: (operation: Promise<Result<BgmApplied, AppError>>) => void;
};

type VolumeDelivery = {
  readonly inFlight: (VolumeRequest & {
    readonly id: number;
    readonly completedResult: VolumeResult | undefined;
  }) | undefined;
  readonly pending: VolumeRequest | undefined;
  readonly nextId: number;
};

type VolumeDeliveryAction =
  | { readonly type: 'requested'; readonly request: VolumeRequest }
  | { readonly type: 'completed'; readonly id: number; readonly result: VolumeResult };

const reduceVolumeDelivery = (state: VolumeDelivery, action: VolumeDeliveryAction): VolumeDelivery => {
  if (action.type === 'requested') {
    if (state.inFlight !== undefined) {
      return { ...state, pending: action.request };
    }
    return {
      inFlight: { ...action.request, id: state.nextId, completedResult: undefined },
      pending: undefined,
      nextId: state.nextId + 1,
    };
  }
  if (state.inFlight?.id !== action.id) return state;
  return {
    inFlight: state.pending === undefined ? undefined : {
      ...state.pending,
      id: state.nextId,
      completedResult: state.pending.value === state.inFlight.value ? action.result : undefined,
    },
    pending: undefined,
    nextId: state.nextId + 1,
  };
};

export const useBgmVolumeDelivery = (
  sendVolume: (value: number) => Promise<Result<BgmApplied, AppError>>,
  beginOperation: () => (operation: Promise<Result<BgmApplied, AppError>>) => void,
): ((value: number) => void) => {
  const [state, dispatch] = useReducer(reduceVolumeDelivery, {
    inFlight: undefined, pending: undefined, nextId: 1,
  });
  const command = state.inFlight;
  const deliverVolume = useEffectEvent(sendVolume);
  useEffect(() => {
    if (command === undefined) return;
    const operation = command.completedResult === undefined
      ? deliverVolume(command.value)
      : Promise.resolve(command.completedResult);
    command.report(operation);
    void operation.then((result) => { dispatch({ type: 'completed', id: command.id, result }); });
  }, [command]);
  return useCallback((value: number): void => {
    dispatch({ type: 'requested', request: { value, report: beginOperation() } });
  }, [beginOperation]);
};
