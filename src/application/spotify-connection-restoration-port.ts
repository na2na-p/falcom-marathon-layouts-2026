import type { SpotifyConnectionStatusDto } from '@/application/spotify-connection-status';

export type SpotifyConnectionRestorationPort = {
  readonly restoreConnection: () => Promise<SpotifyConnectionStatusDto>;
};
