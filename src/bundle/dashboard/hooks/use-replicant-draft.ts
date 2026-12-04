import type { Dispatch, SetStateAction } from 'react';
import { useState } from 'react';

// Replicant 由来の値を初期値とする編集用 draft を持つ hook。
// useReplicant は値到着前に undefined を返すため、useState の初期化子だけでは
// 後から hydrate された永続値が draft に乗らず、初期既定値のまま固定される。
// source の identity が変わるたび draft を作り直し、遅れて届いた値を反映する。
export const useReplicantDraft = <S, D>(
  source: S,
  toDraft: (source: S) => D,
): readonly [D, Dispatch<SetStateAction<D>>] => {
  const [draft, setDraft] = useState<D>(() => toDraft(source));
  const [seenSource, setSeenSource] = useState<S>(source);
  if (source !== seenSource) {
    setSeenSource(source);
    setDraft(toDraft(source));
  }
  return [draft, setDraft];
};
