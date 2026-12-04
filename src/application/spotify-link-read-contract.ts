import { defineReplicantRead } from '@/application/replicant-subscription';

export type SpotifyLinkDTO = {
  readonly configured: boolean;
  readonly connected: boolean;
  readonly authorizedAt: string;
  readonly expiresAt: string;
  readonly pendingAuth: boolean;
  readonly lastError: string;
};

export const spotifyLinkRead = defineReplicantRead<SpotifyLinkDTO>()('spotifyLink');
