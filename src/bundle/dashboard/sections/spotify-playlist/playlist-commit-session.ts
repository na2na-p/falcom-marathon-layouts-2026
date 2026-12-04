import type { SpotifyCommitPlaylistPayload, SpotifyPlaylistViewDTO } from '@/application/spotify-playlist-contract';
import type { PlaylistDraft, PlaylistDraftRow } from '@/bundle/dashboard/sections/spotify-playlist/playlist-draft';
import { trackUrisOf } from '@/bundle/dashboard/sections/spotify-playlist/playlist-draft';

export class PlaylistCommitSession {
  private constructor(
    private readonly base: SpotifyPlaylistViewDTO,
    private readonly rows: readonly PlaylistDraftRow[],
  ) {}

  static begin(draft: PlaylistDraft): PlaylistCommitSession | undefined {
    return draft.base === null ? undefined : new PlaylistCommitSession(draft.base, draft.working);
  }

  get payload(): SpotifyCommitPlaylistPayload {
    return {
      expectedSnapshotId: this.base.snapshotId,
      expectedTrackUris: this.base.items.map((item) => item.trackUri),
      trackUris: trackUrisOf(this.rows),
    };
  }

  complete(draft: PlaylistDraft, snapshotId: string): PlaylistDraft {
    if (draft.base === null) return draft;
    const rows = this.rows;
    return {
      ...draft,
      base: {
        name: draft.base.name,
        snapshotId,
        totalCount: rows.length,
        items: rows.map((row) => row.track),
      },
    };
  }
}
