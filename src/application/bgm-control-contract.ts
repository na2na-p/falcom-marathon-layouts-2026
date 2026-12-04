import { z } from 'zod';

import { defineMessageOperation } from '@/application/message-operation';

export type BgmApplied = { readonly applied: boolean };

export const bgmPlayMessage = defineMessageOperation<BgmApplied>()(
  'bgm:play', z.undefined(),
);

export const bgmStopMessage = defineMessageOperation<BgmApplied>()(
  'bgm:stop', z.undefined(),
);

export const bgmNextMessage = defineMessageOperation<BgmApplied>()(
  'bgm:next', z.undefined(),
);

export const bgmPrevMessage = defineMessageOperation<BgmApplied>()(
  'bgm:prev', z.undefined(),
);

const playTrackSchema = z
  .object({
    trackUri: z.string().startsWith('spotify:track:', '曲の URI が不正です'),
  })
  .readonly();

export const bgmPlayTrackMessage = defineMessageOperation<BgmApplied>()(
  'bgm:playTrack', playTrackSchema,
);

const setVolumeSchema = z
  .object({
    volumePercent: z.number().int().min(0).max(100),
  })
  .readonly();

export const bgmSetVolumeMessage = defineMessageOperation<BgmApplied>()(
  'bgm:setVolume', setVolumeSchema,
);

const setModeSchema = z
  .object({ enabled: z.boolean({ error: 'enabled は真偽値で指定してください' }) },
    { error: '設定はオブジェクトで指定してください' })
  .readonly();

export const bgmSetRepeatMessage = defineMessageOperation<BgmApplied>()(
  'bgm:setRepeat', setModeSchema,
);

export const bgmSetShuffleMessage = defineMessageOperation<BgmApplied>()(
  'bgm:setShuffle', setModeSchema,
);

const setTrackReasonSchema = z.object({
  trackUri: z.string({ error: '曲の URI が不正です' }).startsWith('spotify:track:', '曲の URI が不正です'),
  reason: z.string({ error: '選曲理由は文字列で指定してください' }),
}, { error: '選曲理由の入力が不正です' }).readonly();

export const bgmSetTrackReasonMessage = defineMessageOperation<BgmApplied>()(
  'bgm:setTrackReason', setTrackReasonSchema,
);

