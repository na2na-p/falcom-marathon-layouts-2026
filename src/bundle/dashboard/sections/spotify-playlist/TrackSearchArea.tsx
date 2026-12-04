
import type { ReactElement } from 'react';
import { useEffect } from 'react';

import type { SpotifyTrackDTO } from '@/application/spotify-playlist-contract';
import { AckBanner } from '@/bundle/dashboard/components/AckBanner';
import { Button } from '@/bundle/dashboard/components/Button';
import { Field } from '@/bundle/dashboard/components/Field';
import { Input } from '@/bundle/dashboard/components/Input';
import { SubArea } from '@/bundle/dashboard/components/Section';
import type { AckState } from '@/bundle/dashboard/lib/ack-state';
import {
  captionStyle,
  metaCellStyle,
  rowHeadingStyle,
  rowStyle,
  scrollableListStyle,
  trackNameStyle,
} from '@/bundle/dashboard/sections/spotify-playlist/styles';

export const TrackSearchArea = ({
  query,
  results,
  searchState,
  disabled,
  onQueryChange,
  onAdd,
}: {
  readonly query: string;
  readonly results: readonly SpotifyTrackDTO[];
  readonly searchState: AckState<readonly SpotifyTrackDTO[]>;
  readonly disabled: boolean;
  readonly onQueryChange: (query: string) => void;
  readonly onAdd: (track: SpotifyTrackDTO) => void;
}): ReactElement => {
  useEffect(() => (): void => { onQueryChange(''); }, [onQueryChange]);
  return (
    <SubArea title="曲を追加">
      <Field label="曲名・アーティストで検索" hint="2 文字以上で検索します">
        <Input
          testId="playlist-search-input"
          type="search"
          value={query}
          disabled={disabled}
          placeholder="検索語を入力"
          onChange={(event) => {
            onQueryChange(event.target.value);
          }}
        />
      </Field>
      {results.length === 0 ? (
        <p data-testid="playlist-search-empty" style={captionStyle}>
          検索結果はありません
        </p>
      ) : (
        <ul data-testid="playlist-search-results" style={scrollableListStyle}>
          {results.map((track) => (
            <li key={track.trackUri} data-testid="playlist-search-row" style={rowStyle}>
              <div style={rowHeadingStyle}>
                <span title={track.trackName} style={trackNameStyle}>
                  {track.trackName}
                </span>
                <Button
                  tone="secondary"
                  size="xs"
                  testId="playlist-search-add"
                  disabled={disabled}
                  onClick={() => {
                    onAdd(track);
                  }}
                >
                  追加
                </Button>
              </div>
              <span style={metaCellStyle}>
                {track.artistNames.join('、')} / {track.albumName}
              </span>
            </li>
          ))}
        </ul>
      )}
      <AckBanner
        state={searchState}
        renderSuccess={(tracks) => `検索結果 ${tracks.length} 件`}
      />
    </SubArea>
  );
};
