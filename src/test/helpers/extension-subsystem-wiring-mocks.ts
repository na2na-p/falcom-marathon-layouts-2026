import { afterEach, vi } from 'vitest';

import type { BgmPlayerGateway } from '@/application/bgm-player-gateway';
import type { LiveSchedulePublisher } from '@/application/live-schedule-publisher';
import type { MasterCatalogSource } from '@/application/master-catalog-source';
import * as wiring from '@/bundle/extension/wire';
import * as bgmGateway from '@/infrastructure/bgm/go-librespot-bgm-player-gateway';
import * as eventsClient from '@/infrastructure/bgm/go-librespot-events-client';
import * as pcmRelay from '@/infrastructure/bgm/pcm-relay';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import * as liveMirror from '@/infrastructure/live-mirror/google-sheets-live-mirror-gateway';
import * as masterCatalog from '@/infrastructure/master-catalog/google-sheets-master-catalog-gateway';
import type { AppMetrics } from '@/infrastructure/metrics/app-metrics';
import * as tokenStore from '@/infrastructure/spotify/spotify-token-store';
import * as spotifyGateway from '@/infrastructure/spotify/spotify-web-api-gateway';
import type { createSpotifyWebApiGateway } from '@/test/helpers/spotify-gateway-mocks';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

type BgmOverrides = Parameters<typeof wiring.wireBgmFromEnv>[1] & {
  readonly gatewayFactory?: (apiBaseUrl: string) => BgmPlayerGateway;
  readonly eventsClientFactory?: typeof eventsClient.createGoLibrespotEventsClient;
  readonly relayFactory?: typeof pcmRelay.createPcmRelay;
};

export const wireBgmFromEnv = (
  nodecg: Parameters<typeof wiring.wireBgmFromEnv>[0],
  config: {
    readonly playlistUri?: string;
    readonly librespotApiUrl: string;
    readonly pcmPipePath: string;
    readonly pcmWsPort: number;
  } | undefined,
  overrides: BgmOverrides,
): ReturnType<typeof wiring.wireBgmFromEnv> => {
  if (config !== undefined) {
    vi.stubEnv('BGM_PLAYLIST_URI', config.playlistUri);
    vi.stubEnv('BGM_LIBRESPOT_API_URL', config.librespotApiUrl);
    vi.stubEnv('BGM_PCM_PIPE_PATH', config.pcmPipePath);
    vi.stubEnv('BGM_PCM_WS_PORT', String(config.pcmWsPort));
  }
  const gatewayFactory = overrides.gatewayFactory;
  if (gatewayFactory !== undefined) {
    vi.spyOn(bgmGateway, 'createGoLibrespotBgmPlayerGateway')
      .mockImplementation((settings) => gatewayFactory(settings.apiBaseUrl));
  }
  if (overrides.eventsClientFactory !== undefined) {
    vi.spyOn(eventsClient, 'createGoLibrespotEventsClient').mockImplementation(overrides.eventsClientFactory);
  }
  if (overrides.relayFactory !== undefined) {
    vi.spyOn(pcmRelay, 'createPcmRelay').mockImplementation(overrides.relayFactory);
  }
  return wiring.wireBgmFromEnv(nodecg, { errorReporter: overrides.errorReporter, metrics: overrides.metrics });
};

type SpotifyOverrides = {
  readonly tokenStoreFactory?: (filePath: string) => tokenStore.SpotifyTokenStore;
  readonly gatewayFactory?: typeof createSpotifyWebApiGateway;
};

export const wireSpotifyFromEnv = (
  nodecg: Parameters<typeof wiring.wireSpotifyFromEnv>[0],
  deps: Parameters<typeof wiring.wireSpotifyFromEnv>[1],
  config?: {
    readonly clientId?: string;
    readonly tokenStorePath: string;
    readonly playlistUri?: string;
  },
  overrides: SpotifyOverrides = {},
): ReturnType<typeof wiring.wireSpotifyFromEnv> => {
  if (config !== undefined) {
    vi.stubEnv('SPOTIFY_CLIENT_ID', config.clientId);
    vi.stubEnv('SPOTIFY_TOKEN_STORE_PATH', config.tokenStorePath);
    vi.stubEnv('BGM_PLAYLIST_URI', config.playlistUri);
  }
  if (overrides.tokenStoreFactory !== undefined) {
    vi.spyOn(tokenStore, 'createSpotifyTokenStore').mockImplementation(overrides.tokenStoreFactory);
  }
  if (overrides.gatewayFactory !== undefined) {
    vi.spyOn(spotifyGateway, 'createSpotifyWebApiGateway').mockImplementation(overrides.gatewayFactory);
  }
  return wiring.wireSpotifyFromEnv(nodecg, deps);
};

export const buildWiringFromEnv = (
  nodecg: Parameters<typeof wiring.buildWiringFromEnv>[0],
  deps: ErrorReportingDeps & {
    readonly metrics: AppMetrics;
    readonly masterGateway: MasterCatalogSource;
    readonly liveMirrorGateway: LiveSchedulePublisher;
    readonly now?: () => string;
  },
): ReturnType<typeof wiring.buildWiringFromEnv> => {
  vi.stubEnv('MASTER_SHEETS_SPREADSHEET_ID', 'master');
  vi.stubEnv('LIVE_SHEETS_SPREADSHEET_ID', 'live');
  vi.stubEnv('LIVE_SHEETS_TAB_GID', '0');
  vi.spyOn(masterCatalog, 'createSheetsValuesReader').mockReturnValue(
    () => Promise.reject(new Error('未使用の Sheets 読取')),
  );
  vi.spyOn(liveMirror, 'createSheetsValuesWriter').mockReturnValue(
    () => Promise.reject(new Error('未使用の Sheets 書込')),
  );
  vi.spyOn(masterCatalog, 'createMasterCatalogGateway').mockReturnValue(deps.masterGateway);
  vi.spyOn(liveMirror, 'createLiveMirrorGateway').mockReturnValue(deps.liveMirrorGateway);
  if (deps.now !== undefined) vi.spyOn(Date.prototype, 'toISOString').mockImplementation(deps.now);
  return wiring.buildWiringFromEnv(nodecg, deps.metrics, deps.errorReporter);
};
