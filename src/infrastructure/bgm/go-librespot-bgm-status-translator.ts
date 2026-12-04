import { z } from 'zod';

import type { BgmNowPlaying, BgmPlaybackState, BgmPlayerStatus } from '@/application/bgm-player-gateway';
import type { BgmStatusChange } from '@/application/bgm-status-change';
import { goLibrespotContextStatusSchema } from '@/infrastructure/bgm/go-librespot-status-response-contract';

const trackSchema = z
  .object({
    uri: z.string().optional(),
    name: z.string(),
    album_name: z.string(),
    artist_names: z.array(z.string()).readonly(),
  })
  .readonly();

export const goLibrespotStatusSchema = z
  .object({
    volume: z.number(),
    volume_steps: z.number(),
    stopped: z.boolean().optional(),
    paused: z.boolean().optional(),
    track: trackSchema.nullish(),
    ...goLibrespotContextStatusSchema.partial({ repeat_context: true, shuffle_context: true }).shape,
  })
  .readonly();

export type GoLibrespotStatus = z.infer<typeof goLibrespotStatusSchema>;

const toPlaybackState = (raw: GoLibrespotStatus): BgmPlaybackState => {
  if (raw.stopped === true) return 'stopped';
  if (raw.paused === true) return 'paused';
  return 'playing';
};

const toVolumePercent = (volume: number, volumeSteps: number): number =>
  volumeSteps > 0 ? Math.round((volume / volumeSteps) * 100) : 0;

const toNowPlaying = (raw: GoLibrespotStatus): BgmNowPlaying | null =>
  raw.track === null || raw.track === undefined ? null : translateTrack(raw.track);

export const translateGoLibrespotStatus = (raw: GoLibrespotStatus): BgmPlayerStatus => ({
  playbackState: toPlaybackState(raw),
  volumePercent: toVolumePercent(raw.volume, raw.volume_steps),
  nowPlaying: toNowPlaying(raw),
});

const translateTrack = (track: z.infer<typeof trackSchema>): BgmNowPlaying => ({
  trackUri: track.uri ?? '', trackName: track.name,
  albumName: track.album_name, artistNames: track.artist_names,
});

const envelopeSchema = z.object({ type: z.string(), data: z.unknown().optional() });
const volumeSchema = z.object({ value: z.number(), max: z.number() });

export const translateGoLibrespotEvent = (raw: unknown): BgmStatusChange | null => {
  const envelope = envelopeSchema.safeParse(raw);
  if (!envelope.success) return null;
  const { type, data } = envelope.data;
  switch (type) {
    case 'playing':
    case 'will_play': return { playbackState: 'playing' };
    case 'paused': return { playbackState: 'paused' };
    case 'stopped':
    case 'inactive': return { playbackState: 'stopped' };
    case 'metadata': {
      const track = trackSchema.safeParse(data);
      return track.success ? { nowPlaying: translateTrack(track.data) } : null;
    }
    case 'volume': {
      const volume = volumeSchema.safeParse(data);
      return volume.success ? { volumePercent: toVolumePercent(volume.data.value, volume.data.max) } : null;
    }
    default: return null;
  }
};
