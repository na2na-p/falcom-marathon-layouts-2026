import { afterEach, describe, expect, it, vi } from 'vitest';

import { readGraphicsAssetsFromEnv } from '@/bundle/extension/graphics-assets';

afterEach(() => { vi.unstubAllEnvs(); });

const readAssets = (values: Readonly<Record<string, string>>): ReturnType<typeof readGraphicsAssetsFromEnv> => {
  ['GRAPHICS_EVENT_LOGO_URL', 'GRAPHICS_RUNNER_ICON_URL',
    'GRAPHICS_COMMENTATOR_ICON_URL', 'GRAPHICS_BGM_ICON_URL'].forEach((key) => {
    vi.stubEnv(key, values[key]);
  });
  return readGraphicsAssetsFromEnv();
};

describe('readGraphicsAssetsFromEnv', () => {
  it('HTTP(S) の絶対 URL だけを graphicsAssets に渡す', () => {
    expect(
      readAssets({
        GRAPHICS_EVENT_LOGO_URL: ' https://cdn.example.test/logo.png ',
        GRAPHICS_RUNNER_ICON_URL: 'http://cdn.example.test/runner.svg',
        GRAPHICS_COMMENTATOR_ICON_URL: 'ftp://cdn.example.test/commentator.svg',
        GRAPHICS_BGM_ICON_URL: 'https://user:pass@cdn.example.test/bgm.svg',
      }),
    ).toStrictEqual({
      eventLogoUrl: 'https://cdn.example.test/logo.png',
      runnerIconUrl: 'http://cdn.example.test/runner.svg',
      commentatorIconUrl: undefined,
      bgmIconUrl: undefined,
    });
  });

  it('空欄・不正値は undefined にして既定表示へ戻す', () => {
    expect(
      readAssets({
        GRAPHICS_EVENT_LOGO_URL: '',
        GRAPHICS_RUNNER_ICON_URL: 'relative.png',
      }),
    ).toStrictEqual({
      eventLogoUrl: undefined,
      runnerIconUrl: undefined,
      commentatorIconUrl: undefined,
      bgmIconUrl: undefined,
    });
  });
});
