import { useEffect, useRef, useState } from 'react';

import type { ClientReplicantLike } from '@/application/replicant-subscription';

// NodeCG client Replicant を購読し最新値を React state で返す hook。
// 関心: Replicant の change イベントを React の更新サイクルへ橋渡しすることに限定する。
// graphics/hooks/use-replicant.ts と同方針だが bundle 間循環依存を避けて独立して持つ。
//
// 同名 Replicant は NodeCG SDK が同一参照を返す idempotent 仕様だが、
// 呼出側が render 毎に新規 instance を渡す誤実装に対しても listener 累積が起きないよう
// 初回 mount 時点の replicant を useRef でピン留めし、useEffect の依存配列を空に閉じる。
export const useReplicant = <T>(
  replicant: ClientReplicantLike<T>,
): T | undefined => {
  const replicantRef = useRef<ClientReplicantLike<T>>(replicant);
  const [value, setValue] = useState<T | undefined>(
    () => replicantRef.current.value,
  );

  useEffect(() => {
    const target = replicantRef.current;
    const handler = (newValue: T | undefined): void => {
      setValue(newValue);
    };
    target.on('change', handler);
    return (): void => {
      target.off('change', handler);
    };
  }, []);

  return value;
};
