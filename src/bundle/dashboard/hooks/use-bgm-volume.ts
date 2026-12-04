import { useEffect, useState } from 'react';

// BGM 音量スライダーの状態を扱う hook。
// 関心: 「表示値は即時・送信は debounce・外部変化への追従(ただしドラッグ中は停止)」の 3 点に限定する。
//
// 送信 debounce: pending の identity が変わるたび前の timer を解除して貼り直し、沈黙 debounceMs 後に
// 1 度だけ commit する(ドラッグ中の連続 onChange を 1 送信へ集約する)。
// 外部追従: 公式アプリ操作で volumePercent が変わったら表示へ反映する。ただしドラッグ中は表示を凍結し、
// 届いた外部値は seenExternal に吸収しておく(離した瞬間に古い値へ巻き戻る stale 適用を防ぎ、以降の
// 新しい外部変化にだけ追従させるため)。
// render 位相での state 調整(useReplicantDraft と同じ流儀)で行い、effect 内 setState を避ける。

const clampVolume = (raw: number): number => {
  if (Number.isNaN(raw)) return 0;
  return Math.min(100, Math.max(0, Math.round(raw)));
};

type UseBgmVolumeParams = {
  // 購読中の bgmStatus.volumePercent。未取得は undefined。
  readonly externalVolume: number | undefined;
  // debounce 後に確定送信する副作用(section 側で bgm:setVolume を発火する)。
  readonly onCommit: (volumePercent: number) => void;
  readonly debounceMs: number;
};

type UseBgmVolumeResult = {
  // スライダーに表示する現在値(0..100 整数)。
  readonly value: number;
  // ユーザー操作(onChange)。表示を即時更新し、送信は debounce する。
  readonly setValue: (next: number) => void;
  readonly beginDrag: () => void;
  readonly endDrag: () => void;
};

export const useBgmVolume = ({
  externalVolume,
  onCommit,
  debounceMs,
}: UseBgmVolumeParams): UseBgmVolumeResult => {
  const [value, setValueState] = useState<number>(() =>
    clampVolume(externalVolume ?? 0),
  );
  const [dragging, setDragging] = useState<boolean>(false);
  const [seenExternal, setSeenExternal] = useState<number | undefined>(
    externalVolume,
  );
  // 送信対象。null は「まだユーザー操作なし」。新しい object identity で debounce timer を貼り直す。
  const [pending, setPending] = useState<{ readonly value: number } | null>(
    null,
  );

  // 外部変化の反映(render 位相・effect ではないため set-state-in-effect には抵触しない)。
  if (externalVolume !== undefined && externalVolume !== seenExternal) {
    setSeenExternal(externalVolume);
    // ドラッグ中は表示を凍結する(外部値は seenExternal へ吸収済み・離した後の巻き戻りを防ぐ)。
    if (!dragging) setValueState(clampVolume(externalVolume));
  }

  useEffect(() => {
    if (pending === null) return undefined;
    const committed = pending.value;
    const timerId = setTimeout(() => {
      onCommit(committed);
    }, debounceMs);
    return (): void => {
      clearTimeout(timerId);
    };
  }, [pending, onCommit, debounceMs]);

  const setValue = (next: number): void => {
    const clamped = clampVolume(next);
    setValueState(clamped);
    setPending({ value: clamped });
  };
  const beginDrag = (): void => {
    setDragging(true);
  };
  const endDrag = (): void => {
    setDragging(false);
  };

  return { value, setValue, beginDrag, endDrag };
};
