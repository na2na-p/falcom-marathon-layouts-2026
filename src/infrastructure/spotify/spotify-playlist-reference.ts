export const parseSpotifyPlaylistReference = (playlistUri: string): string | undefined => {
  const uriMatch = /^spotify:playlist:([A-Za-z0-9]+)$/u.exec(playlistUri);
  if (uriMatch?.[1] !== undefined) return uriMatch[1];
  const urlMatch = /^https:\/\/open\.spotify\.com\/playlist\/([A-Za-z0-9]+)/u.exec(
    playlistUri,
  );
  return urlMatch?.[1];
};
