import { z } from 'zod';

import { defineMessageOperation } from '@/application/message-operation';

export type SpotifyAuthorizationStart = {
  readonly authorizeUrl: string;
  readonly state: string;
};

export type SpotifyBeginAuthResultDTO = { readonly authorizeUrl: string };

const beginAuthSchema = z
  .object({ origin: z.string().min(1, 'origin を指定してください') })
  .readonly();

export const spotifyBeginAuthMessage = defineMessageOperation<SpotifyBeginAuthResultDTO>()(
  'spotify:beginAuth', beginAuthSchema,
);

