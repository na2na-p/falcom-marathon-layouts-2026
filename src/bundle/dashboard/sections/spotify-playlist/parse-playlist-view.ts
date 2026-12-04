import { z } from 'zod';

import type { SpotifyPlaylistViewDTO } from '@/application/spotify-playlist-contract';


// 競合(CONFLICT)の ack に同梱される最新一覧を読み取る。
// AppError.details は unknown 契約であり、型アサーションは使えないため zod で形状を検証してから採用する
// (検証に落ちた場合は呼出側が再取得へ倒す)。

const trackSchema = z
  .object({
    trackUri: z.string(),
    trackName: z.string(),
    artistNames: z.array(z.string()),
    albumName: z.string(),
  })
  .readonly();

const playlistViewSchema = z
  .object({
    name: z.string(),
    snapshotId: z.string(),
    totalCount: z.number(),
    items: z.array(trackSchema),
  })
  .readonly();

// null を受け取った場合も呼出側で再取得できるようにする。
const conflictDetailsSchema = z
  .object({ latest: playlistViewSchema.nullable() })
  .readonly();

export const parseConflictLatest = (
  details: unknown,
): SpotifyPlaylistViewDTO | undefined => {
  const parsed = conflictDetailsSchema.safeParse(details);
  if (!parsed.success) return undefined;
  return parsed.data.latest ?? undefined;
};
