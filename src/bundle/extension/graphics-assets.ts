import type { GraphicsAssetsDTO } from '@/application/graphics-display-settings-read-contract';

const GRAPHICS_ASSET_ENV_KEYS = {
  eventLogoUrl: 'GRAPHICS_EVENT_LOGO_URL',
  runnerIconUrl: 'GRAPHICS_RUNNER_ICON_URL',
  commentatorIconUrl: 'GRAPHICS_COMMENTATOR_ICON_URL',
  bgmIconUrl: 'GRAPHICS_BGM_ICON_URL',
} as const satisfies Record<keyof GraphicsAssetsDTO, string>;

const parseHttpUrl = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '') return undefined;
  try {
    const url = new URL(trimmed);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username !== '' || url.password !== '') {
      return undefined;
    }
    return url.href;
  } catch {
    return undefined;
  }
};

export const readGraphicsAssetsFromEnv = (): GraphicsAssetsDTO => ({
  eventLogoUrl: parseHttpUrl(process.env[GRAPHICS_ASSET_ENV_KEYS.eventLogoUrl]),
  runnerIconUrl: parseHttpUrl(process.env[GRAPHICS_ASSET_ENV_KEYS.runnerIconUrl]),
  commentatorIconUrl: parseHttpUrl(process.env[GRAPHICS_ASSET_ENV_KEYS.commentatorIconUrl]),
  bgmIconUrl: parseHttpUrl(process.env[GRAPHICS_ASSET_ENV_KEYS.bgmIconUrl]),
});
