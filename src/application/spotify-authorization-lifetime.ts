export const SpotifyAuthorizationLifetime = {
  milliseconds: 5 * 60 * 1000,
  get minutes(): number { return this.milliseconds / 60_000; },
} as const;
