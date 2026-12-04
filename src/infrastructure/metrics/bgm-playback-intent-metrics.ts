import type { BgmPlaybackState } from '@/application/bgm-player-gateway';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';

export const createBgmPlaybackIntentMetrics = (): {
  readonly request: (playing: boolean) => void;
  readonly observe: (state: BgmPlaybackState) => void;
  readonly read: () => boolean;
} => {
  const intent: MutableRef<boolean | undefined> = { current: undefined };
  return {
    request: (playing): void => {
      // eslint-disable-next-line functional/immutable-data -- 操作者の要求は実際の再生状態と独立して保持する
      intent.current = playing;
    },
    observe: (state): void => {
      if (intent.current !== undefined) return;
      // eslint-disable-next-line functional/immutable-data -- 操作前だけ初回観測を要求の初期値にする
      intent.current = state === 'playing';
    },
    read: () => intent.current ?? false,
  };
};
