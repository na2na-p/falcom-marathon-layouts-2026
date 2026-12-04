export type SpotifyConnectionStatusDto = {
  readonly connected: boolean;
  readonly authorizedAt: string;
  readonly expiresAt: string;
};
