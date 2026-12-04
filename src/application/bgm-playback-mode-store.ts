import type { BgmPlaybackModesDTO } from '@/application/bgm-playback-read-contract';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

export type BgmPlaybackModeStore = {
  readonly read: () => BgmPlaybackModesDTO;
  readonly save: (modes: BgmPlaybackModesDTO) => Result<void, AppError>;
};
