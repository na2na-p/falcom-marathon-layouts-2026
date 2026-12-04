import { useCallback, useEffect, useEffectEvent, useReducer } from 'react';

import type { MessageTransport } from '@/application/message-operation';
import type { SpotifyTrackDTO } from '@/application/spotify-playlist-contract';
import { spotifySearchTracksMessage } from '@/application/spotify-playlist-contract';
import { useMessageOperation } from '@/bundle/dashboard/hooks/use-send-message';
import type { AckState } from '@/bundle/dashboard/lib/ack-state';
import { idleAck, pendingAck, settledAck } from '@/bundle/dashboard/lib/ack-state';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

type TrackSearchRequest = { readonly query: string; readonly id: number };
type TrackSearchState = {
  readonly query: string;
  readonly revision: number;
  readonly invalidatedThrough: number;
  readonly pending: TrackSearchRequest | undefined;
  readonly inFlight: TrackSearchRequest | undefined;
  readonly displayedResults: {
    readonly request: TrackSearchRequest;
    readonly tracks: readonly SpotifyTrackDTO[];
  } | undefined;
  readonly lastCompleted: AckState<readonly SpotifyTrackDTO[]>;
  readonly acknowledgement: AckState<readonly SpotifyTrackDTO[]>;
};
type TrackSearchAction =
  | { readonly type: 'input'; readonly query: string }
  | { readonly type: 'ready'; readonly request: TrackSearchRequest }
  | {
      readonly type: 'completed';
      readonly id: number;
      readonly result: Result<readonly SpotifyTrackDTO[], AppError>;
    };

const reduceTrackSearch = (state: TrackSearchState, action: TrackSearchAction): TrackSearchState => {
  if (action.type === 'input') {
    if (action.query.length < 2) {
      return {
        ...state, query: action.query, revision: state.revision + 1,
        invalidatedThrough: state.revision,
        pending: undefined,
        displayedResults: undefined,
        lastCompleted: idleAck(),
        acknowledgement: idleAck(),
      };
    }
    return {
      ...state, query: action.query, revision: state.revision + 1,
      pending: undefined,
    };
  }
  if (action.type === 'ready') {
    if (action.request.id !== state.revision) return state;
    return {
      ...state,
      inFlight: state.inFlight ?? action.request,
      pending: state.inFlight === undefined ? undefined : action.request,
      acknowledgement: pendingAck(),
    };
  }
  if (state.inFlight?.id !== action.id) return state;
  const isCurrentQuery = state.revision === action.id;
  const completed = settledAck(action.result);
  const displayHistoricalResult = state.pending !== undefined && action.id > state.invalidatedThrough;
  return {
    ...state,
    inFlight: state.pending,
    pending: undefined,
    lastCompleted: isCurrentQuery ? completed : state.lastCompleted,
    displayedResults: action.result.success && (isCurrentQuery || displayHistoricalResult)
      ? { request: state.inFlight, tracks: action.result.data } : state.displayedResults,
    acknowledgement: state.pending !== undefined ? pendingAck()
      : isCurrentQuery ? completed : state.lastCompleted,
  };
};

type SpotifyTrackSearch = {
  readonly query: string;
  readonly setQuery: (next: string) => void;
  readonly results: readonly SpotifyTrackDTO[];
  readonly searchState: AckState<readonly SpotifyTrackDTO[]>;
};

export const useSpotifyTrackSearch = (transport: MessageTransport): SpotifyTrackSearch => {
  const operation = useMessageOperation(transport, spotifySearchTracksMessage);
  const [state, dispatch] = useReducer(reduceTrackSearch, {
    query: '', revision: 0, invalidatedThrough: 0, pending: undefined, inFlight: undefined,
    displayedResults: undefined, lastCompleted: idleAck<readonly SpotifyTrackDTO[]>(),
    acknowledgement: idleAck<readonly SpotifyTrackDTO[]>(),
  });
  const { query, revision, inFlight } = state;
  const sendSearch = useEffectEvent(operation.send);

  useEffect(() => {
    if (query.length < 2) return;
    const timerId = setTimeout(() => {
      dispatch({ type: 'ready', request: { query, id: revision } });
    }, 300);
    return (): void => { clearTimeout(timerId); };
  }, [query, revision]);

  useEffect(() => {
    if (inFlight === undefined) return;
    void sendSearch({ query: inFlight.query }).then((result) => {
      dispatch({ type: 'completed', id: inFlight.id, result });
    });
  }, [inFlight]);

  const setQuery = useCallback((next: string): void => { dispatch({ type: 'input', query: next }); }, []);
  return {
    query: state.query, setQuery,
    results: state.displayedResults?.tracks ?? [], searchState: state.acknowledgement,
  };
};
