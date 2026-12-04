import { z } from 'zod';

import { defineMessageOperation } from '@/application/message-operation';

const nonEmptyString = z.string().min(1);

const scheduleGoToTargetSchema = z.union([
  z.literal('next'),
  z.literal('first'),
  z.object({ gameId: nonEmptyString }).readonly(),
]);

export type ScheduleGoToTarget = z.infer<typeof scheduleGoToTargetSchema>;

export type ProgressResult = {
  readonly committed: boolean;
  readonly currentGameId: string | null;
  readonly hasNext: boolean;
};

export type ScheduleMutationResult = {
  readonly affectedGameId: string | null;
  readonly recalculated: boolean;
  readonly mirrored: boolean;
};

const scheduleGoToSchema = z
  .object({
    target: scheduleGoToTargetSchema,
    commit: z.boolean(),
  })
  .readonly();

export type ScheduleGoToPayload = z.infer<typeof scheduleGoToSchema>;

export const scheduleGoToMessage = defineMessageOperation<ProgressResult>()(
  'schedule:goTo', scheduleGoToSchema,
);

const scheduleInsertBackupSchema = z
  .object({
    gameId: nonEmptyString,
    position: z.number().int().min(0),
  })
  .readonly();

export type ScheduleInsertBackupPayload = z.infer<typeof scheduleInsertBackupSchema>;

export const scheduleInsertBackupMessage = defineMessageOperation<ScheduleMutationResult>()(
  'schedule:insertBackup', scheduleInsertBackupSchema,
);

const scheduleReturnBackupSchema = z.object({ gameId: nonEmptyString }).readonly();

export type ScheduleReturnBackupPayload = z.infer<typeof scheduleReturnBackupSchema>;

export const scheduleReturnBackupMessage = defineMessageOperation<ScheduleMutationResult>()(
  'schedule:returnBackup', scheduleReturnBackupSchema,
);

const scheduleSkipSchema = z
  .object({
    gameId: nonEmptyString,
    undo: z.boolean().optional(),
  })
  .readonly();

export type ScheduleSkipPayload = z.infer<typeof scheduleSkipSchema>;

export const scheduleSkipMessage = defineMessageOperation<ScheduleMutationResult>()(
  'schedule:skip', scheduleSkipSchema,
);

const scheduleReorderSchema = z
  .object({
    orderedGameIds: z.array(nonEmptyString).readonly(),
  })
  .readonly();

export type ScheduleReorderPayload = z.infer<typeof scheduleReorderSchema>;

export const scheduleReorderMessage = defineMessageOperation<ScheduleMutationResult>()(
  'schedule:reorder', scheduleReorderSchema,
);

const scheduleOverridePlanSchema = z
  .object({
    gameId: nonEmptyString,
    scheduledStartTime: z.string().nullable().optional(),
    prepTimeSeconds: z.number().int().nullable().optional(),
  })
  .readonly();

export type ScheduleOverridePlanPayload = z.infer<typeof scheduleOverridePlanSchema>;

export const scheduleOverridePlanMessage = defineMessageOperation<ScheduleMutationResult>()(
  'schedule:overridePlan', scheduleOverridePlanSchema,
);

const scheduleAdvanceFromClosingSchema = z
  .object({
    gameId: nonEmptyString,
  })
  .readonly();

export type ScheduleAdvanceFromClosingPayload = z.infer<typeof scheduleAdvanceFromClosingSchema>;

export const scheduleAdvanceFromClosingMessage = defineMessageOperation<ScheduleMutationResult>()(
  'schedule:advanceFromClosing', scheduleAdvanceFromClosingSchema,
);
