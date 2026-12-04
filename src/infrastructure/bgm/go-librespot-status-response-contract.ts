import { z } from 'zod';

export const goLibrespotContextStatusSchema = z.object({
  context_uri: z.string().nullish(),
  repeat_context: z.boolean(),
  shuffle_context: z.boolean(),
});
