import type { BgmPlayerGateway, BgmPlayerStatus } from '@/application/bgm-player-gateway';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err } from '@/domain/shared/result';

// BGM 未設定(BGM_PLAYLIST_URI 不在)時のスタブ。全メソッドが VALIDATION を返す
// (wire の createUnconfiguredMasterGateway と同型・handler 手前で弾く前提の防御)。
export const createUnconfiguredBgmPlayerGateway = (): BgmPlayerGateway => {
  const reject: AppError = appError(
    'VALIDATION',
    'BGM プレイヤーが未設定です(BGM_PLAYLIST_URI を確認してください)',
  );
  return {
    play: (): Promise<Result<void, AppError>> => Promise.resolve(err(reject)),
    playFrom: (): Promise<Result<void, AppError>> =>
      Promise.resolve(err(reject)),
    resume: (): Promise<Result<void, AppError>> => Promise.resolve(err(reject)),
    pause: (): Promise<Result<void, AppError>> => Promise.resolve(err(reject)),
    next: (): Promise<Result<void, AppError>> => Promise.resolve(err(reject)),
    previous: (): Promise<Result<void, AppError>> =>
      Promise.resolve(err(reject)),
    setRepeat: (): Promise<Result<void, AppError>> => Promise.resolve(err(reject)),
    setShuffle: (): Promise<Result<void, AppError>> => Promise.resolve(err(reject)),
    setVolume: (): Promise<Result<void, AppError>> =>
      Promise.resolve(err(reject)),
    fetchStatus: (): Promise<Result<BgmPlayerStatus, AppError>> =>
      Promise.resolve(err(reject)),
  };
};
