import { z } from 'zod';

import { defineMessageOperation } from '@/application/message-operation';
import type { RunnerStatus } from '@/domain/run/runner-status';

const nonEmptyString = z.string().min(1);

export type RunnerOpResult = {
  readonly gameId: string;
  readonly performerId: string;
  readonly status: RunnerStatus;
  readonly elapsedSeconds: number;
  readonly actualStartTime: string | null;
};

export type RunnerResultMutationResult = {
  readonly gameId: string;
  readonly performerId: string;
  readonly status: RunnerStatus;
  readonly confirmed: boolean;
  readonly finishSeconds: number | null;
  readonly raceClosed: boolean;
};

export type MasterOpResult = {
  readonly gameId: string;
  readonly status: RunnerStatus;
  readonly elapsedSeconds: number;
  readonly actualStartTime: string | null;
  readonly startedPerformerIds: readonly string[];
};

const runnerStartSchema = z
  .object({
    gameId: nonEmptyString,
    performerId: nonEmptyString,
  })
  .readonly();

export type RunnerStartPayload = z.infer<typeof runnerStartSchema>;

export const runnerStartMessage = defineMessageOperation<RunnerOpResult>()(
  'runner:start', runnerStartSchema,
);

const runnerPauseResumeSchema = z
  .object({
    gameId: nonEmptyString,
    performerId: nonEmptyString,
    action: z.enum(['pause', 'resume']),
  })
  .readonly();

export type RunnerPauseResumePayload = z.infer<typeof runnerPauseResumeSchema>;

export const runnerPauseResumeMessage = defineMessageOperation<RunnerOpResult>()(
  'runner:pauseResume', runnerPauseResumeSchema,
);

const runnerFinishSchema = z
  .object({
    gameId: nonEmptyString,
    performerId: nonEmptyString,
  })
  .readonly();

export type RunnerFinishPayload = z.infer<typeof runnerFinishSchema>;

export const runnerFinishMessage = defineMessageOperation<RunnerResultMutationResult>()(
  'runner:finish', runnerFinishSchema,
);

const runnerForfeitSchema = z
  .object({
    gameId: nonEmptyString,
    performerId: nonEmptyString,
    reason: z.string(),
  })
  .readonly();

export type RunnerForfeitPayload = z.infer<typeof runnerForfeitSchema>;

export const runnerForfeitMessage = defineMessageOperation<RunnerResultMutationResult>()(
  'runner:forfeit', runnerForfeitSchema,
);

const runnerEditSchema = z.discriminatedUnion('action', [
  z
    .object({
      gameId: nonEmptyString,
      performerId: nonEmptyString,
      action: z.literal('adjust'),
      finishTimeSeconds: z.number().int().min(0),
    })
    .readonly(),
  z
    .object({
      gameId: nonEmptyString,
      performerId: nonEmptyString,
      action: z.literal('revert'),
    })
    .readonly(),
]);

export type RunnerEditPayload = z.infer<typeof runnerEditSchema>;

export const runnerEditMessage = defineMessageOperation<RunnerResultMutationResult>()(
  'runner:edit', runnerEditSchema,
);

const masterStartAllSchema = z
  .object({
    gameId: nonEmptyString,
  })
  .readonly();

export type MasterStartAllPayload = z.infer<typeof masterStartAllSchema>;

export const masterStartAllMessage = defineMessageOperation<MasterOpResult>()(
  'master:startAll', masterStartAllSchema,
);

const masterResetAllSchema = z
  .object({
    gameId: nonEmptyString,
  })
  .readonly();

export type MasterResetAllPayload = z.infer<typeof masterResetAllSchema>;

export const masterResetAllMessage = defineMessageOperation<MasterOpResult>()(
  'master:resetAll', masterResetAllSchema,
);

