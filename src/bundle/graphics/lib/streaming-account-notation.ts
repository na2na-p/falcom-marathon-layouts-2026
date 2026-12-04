// YouTube の表示名にもカンマ類が含まれるため、区切り文字だけで単純分割しない。

export const STREAMING_PLATFORMS = ['twitch', 'youtube', 'nicovideo'] as const;
type StreamingPlatform = (typeof STREAMING_PLATFORMS)[number];

type StreamingChannel = {
  readonly platform: StreamingPlatform | undefined;
  readonly handle: string;
};

const platformAlternatives = STREAMING_PLATFORMS.join('|');

const PLATFORM_PREFIX = new RegExp(
  `^(${platformAlternatives})\\s*:\\s*(.*)$`,
  'iu',
);
const TWITCH_URL_PREFIX = /^(?:https?:\/\/)?(?:www\.)?twitch\.tv\//iu;
const STREAMING_CHANNEL_SEPARATOR = new RegExp(
  `[,，、](?=\\s*(?:(?:${platformAlternatives})\\s*:|${TWITCH_URL_PREFIX.source.slice(1)}))`,
  'iu',
);
const TRAILING_SEPARATORS = /(?:\s*[,，、])+\s*$/u;

const stripAt = (value: string): string => value.replace(/^@/u, '');

const toChannel = (
  platform: StreamingPlatform | undefined,
  handle: string,
): StreamingChannel => (handle === '' ? { platform: undefined, handle } : { platform, handle });

const parseStreamingChannel = (
  streamingChannel: string | undefined,
): StreamingChannel => {
  const trimmed = (streamingChannel ?? '').trim();
  const prefixed = PLATFORM_PREFIX.exec(trimmed);
  if (prefixed !== null) {
    const lowered = (prefixed[1] ?? '').toLowerCase();
    const platform = STREAMING_PLATFORMS.find((candidate) => candidate === lowered);
    const handle = stripAt((prefixed[2] ?? '').trim());
    return toChannel(platform, handle);
  }
  const withoutUrl = trimmed.replace(TWITCH_URL_PREFIX, '');
  if (withoutUrl !== trimmed) {
    return toChannel('twitch', stripAt(withoutUrl.split(/[/?#]/u)[0] ?? ''));
  }
  return toChannel(undefined, stripAt(trimmed));
};

export const parseStreamingChannels = (
  streamingChannel: string | undefined,
): readonly StreamingChannel[] => {
  const trimmed = (streamingChannel ?? '').trim();
  if (trimmed === '') return [];

  return trimmed
    .replace(TRAILING_SEPARATORS, '')
    .split(STREAMING_CHANNEL_SEPARATOR)
    .map((entry) => entry.replace(TRAILING_SEPARATORS, ''))
    .map((entry) => parseStreamingChannel(entry))
    .filter((channel) => channel.handle !== '')
    .filter(
      (channel, index, channels) =>
        channels.findIndex(
          (candidate) =>
            candidate.platform === channel.platform && candidate.handle === channel.handle,
        ) === index,
    );
};
