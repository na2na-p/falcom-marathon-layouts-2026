import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.doUnmock('@/application/bgm-pcm-stream-format');
  vi.resetModules();
});

it('未対応のチャンネル数を無音再生として見逃さず拒否する', async () => {
  for (const channelCount of [1, 4]) {
    vi.resetModules();
    vi.doMock('@/application/bgm-pcm-stream-format', () => ({ bgmPcmStreamFormat: { channelCount } }));
    await expect(import('@/bundle/graphics/lib/bgm-playback-channels')).rejects.toThrow();
  }
  vi.resetModules();
  vi.doUnmock('@/application/bgm-pcm-stream-format');
  const { BgmPlaybackChannels } = await import('@/bundle/graphics/lib/bgm-playback-channels');
  expect(BgmPlaybackChannels.channelCount).toBe(2);
});
