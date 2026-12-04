import { z } from 'zod';

import type { BgmApplied } from '@/application/bgm-control-contract';
import { defineMessageOperation } from '@/application/message-operation';
import { defineReplicantRead } from '@/application/replicant-subscription';

export type BgmBarFrameOnlyDTO = {
  readonly enabled: boolean;
};

export const bgmBarFrameOnlyRead = defineReplicantRead<BgmBarFrameOnlyDTO>()('bgmBarFrameOnly');

const setBarFrameOnlySchema = z
  .object({
    enabled: z.boolean(),
  })
  .readonly();

export const bgmSetBarFrameOnlyMessage = defineMessageOperation<BgmApplied>()(
  'bgm:setBarFrameOnly', setBarFrameOnlySchema,
);
