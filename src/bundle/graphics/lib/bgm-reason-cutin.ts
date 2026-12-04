type BgmReasonCutinState = {
  readonly phase: 'hidden' | 'entering' | 'shown' | 'leaving';
  readonly text: string | null;
  readonly pendingText: string | null;
  readonly enteringReady: boolean;
  readonly enteringCycle: number;
};

type BgmReasonCutinEvent =
  | { readonly type: 'reasonChanged'; readonly text: string | null }
  | { readonly type: 'transitionEnded' }
  | { readonly type: 'enteringFrame' };

export const initialBgmReasonCutinState: BgmReasonCutinState = {
  phase: 'hidden',
  text: null,
  pendingText: null,
  enteringReady: false,
  enteringCycle: 0,
};

export const bgmReasonCutinReducer = (
  state: BgmReasonCutinState,
  event: BgmReasonCutinEvent,
): BgmReasonCutinState => {
  if (event.type === 'enteringFrame') {
    return state.phase === 'entering' ? { ...state, enteringReady: true } : state;
  }
  if (event.type === 'transitionEnded') {
    if (state.phase === 'entering') return state.enteringReady ? { ...state, phase: 'shown' } : state;
    if (state.phase !== 'leaving') return state;
    return state.pendingText === null
      ? { ...initialBgmReasonCutinState, enteringCycle: state.enteringCycle }
      : { ...state, phase: 'entering', text: state.pendingText, pendingText: null, enteringReady: false, enteringCycle: state.enteringCycle + 1 };
  }

  const text = event.text;
  if (state.phase === 'hidden') {
    return text === null ? state : { ...state, phase: 'entering', text, pendingText: null, enteringReady: false, enteringCycle: state.enteringCycle + 1 };
  }
  if (state.phase === 'leaving') {
    return state.pendingText === text ? state : { ...state, pendingText: text };
  }
  if (state.text === text) return state;
  return { ...state, phase: 'leaving', pendingText: text };
};
