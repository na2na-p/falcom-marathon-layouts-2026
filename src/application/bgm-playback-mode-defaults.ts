import type { BgmPlaybackModesDTO } from '@/application/bgm-playback-read-contract';

const BgmPlaybackModeDefaults = Object.freeze({ repeat: true, shuffle: true });

export const resolveBgmPlaybackModes = (modes: BgmPlaybackModesDTO | undefined): BgmPlaybackModesDTO =>
  modes ?? BgmPlaybackModeDefaults;
