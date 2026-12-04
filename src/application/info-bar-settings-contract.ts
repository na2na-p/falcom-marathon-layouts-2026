import { z } from 'zod';

import { defineMessageOperation } from '@/application/message-operation';

export type InfoBarResult = {
  readonly applied: boolean;
};

const infoBarSetSchema = z
  .object({
    mode: z.enum(['parallel', 'rotation']),
    items: z.array(z.string()).readonly(),
    rotationIntervalSeconds: z.number().int().optional(),
  })
  .readonly();

export type InfoBarSetPayload = z.infer<typeof infoBarSetSchema>;

export const infoBarSetMessage = defineMessageOperation<InfoBarResult>()('infobar:set', infoBarSetSchema);
