import { z } from 'zod';

import { defineMessageOperation } from '@/application/message-operation';

export type LayoutDisplayResult = {
  readonly applied: boolean;
};

export type QrCodesResult = {
  readonly applied: boolean;
};

export type PerformerAccountResult = {
  readonly applied: boolean;
};

const layoutDisplaySetSchema = z
  .object({
    showDate: z.boolean(),
  })
  .readonly();

export type LayoutDisplaySetPayload = z.infer<typeof layoutDisplaySetSchema>;

export const layoutDisplaySetMessage = defineMessageOperation<LayoutDisplayResult>()(
  'layoutDisplay:set', layoutDisplaySetSchema,
);

const qrCodesSetSchema = z
  .object({
    left: z.string(),
    right: z.string(),
  })
  .readonly();

export type QrCodesSetPayload = z.infer<typeof qrCodesSetSchema>;

export const qrCodesSetMessage = defineMessageOperation<QrCodesResult>()(
  'qrCodes:set', qrCodesSetSchema,
);

const performerAccountSetSchema = z
  .object({
    rotationIntervalSeconds: z.number().int().min(1),
  })
  .readonly();

export type PerformerAccountSetPayload = z.infer<typeof performerAccountSetSchema>;

export const performerAccountSetMessage = defineMessageOperation<PerformerAccountResult>()(
  'performerAccount:set', performerAccountSetSchema,
);
