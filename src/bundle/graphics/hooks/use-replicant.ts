import { useEffect, useRef, useState } from 'react';

import type { ClientReplicantLike } from '@/application/replicant-subscription';

// NodeCG client Replicant を購読し、最新値を React state として返す hook。
// 関心: 「Replicant の change イベントを React のレンダリングサイクルへ橋渡しする」点に限定する。
// 表示の組み立て・整形・既定値の与え方は呼出側(画面コンポーネント)に委譲する(関心の分離)。
//
// 戻り値の undefined は「declared 完了前」と「明示的に値が無い」を区別しない。画面側は
// undefined をローディング/空の双方を吸収する既定状態として扱う(表示崩れ回避・待機の場合は空配列等で代替)。
//
// 同一名の Replicant は NodeCG が同一参照を返す idempotent 仕様のため、replicant 引数は
// App ルートで安定参照として 1 度だけ生成し、props/コンテキスト経由で受け渡すこと(再購読を避ける)。
//
// 上記契約を hook 内部でも担保するため、初回 mount 時点の replicant を
// useRef にピン留めし、useEffect の依存配列を空にして subscribe は mount/unmount の対のみで完結させる。
// 万一呼出側が render 毎に新規 replicant インスタンスを渡しても、登録/解除の累積が起きず
// 初回 replicant の listenerCount=1 が維持される(累積防御)。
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
