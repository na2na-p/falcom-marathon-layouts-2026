import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { CSSProperties, ReactElement } from 'react';
import { useState } from 'react';

import { Badge } from '@/bundle/dashboard/components/Badge';
import { Button } from '@/bundle/dashboard/components/Button';
import { PlayIcon } from '@/bundle/dashboard/lib/icons';
import type { PlaylistDraftRow } from '@/bundle/dashboard/sections/spotify-playlist/playlist-draft';
import {
  dragHandleStyle,
  indexNumberStyle,
  metaCellStyle,
  rowActionsStyle,
  rowHeadingStyle,
  rowStyle,
  reasonInputStyle,
  reasonRowStyle,
  trackMetaStyle,
  trackNameStyle,
} from '@/bundle/dashboard/sections/spotify-playlist/styles';

// 編集中の曲 1 行(sortable)。行の識別は rowKey で行い、同一楽曲の重複行も別行として扱う。
// 再生中の曲は「再生中」バッジで示す(bgmStatus.nowPlaying.trackUri との照合結果を受け取る)。
//
// 再生ボタンは disabled を受けない。編集系(並べ替え・削除)を塞ぐ条件は Spotify の認可状態であり、
// 再生は go-librespot 側の別経路で成立するため、認可切れや未確定編集を理由に事前に塞がない
// (押して失敗した場合は ack のエラー表示に任せる)。

export const TrackRow = ({
  row,
  index,
  nowPlaying,
  disabled,
  onRemove,
  onPlay,
  reason,
  onSaveReason,
  reasonSaving,
}: {
  readonly row: PlaylistDraftRow;
  readonly index: number;
  readonly nowPlaying: boolean;
  readonly disabled: boolean;
  readonly onRemove: (rowKey: string) => void;
  readonly onPlay: (trackUri: string) => void;
  readonly reason: string | undefined;
  readonly onSaveReason: (trackUri: string, reason: string) => void;
  readonly reasonSaving: boolean;
}): ReactElement => {
  const [reasonDraftState, setReasonDraftState] = useState({
    trackUri: row.track.trackUri,
    savedReason: reason,
    value: reason ?? '',
  });
  if (
    reasonDraftState.trackUri !== row.track.trackUri ||
    reasonDraftState.savedReason !== reason
  ) {
    setReasonDraftState({
      trackUri: row.track.trackUri,
      savedReason: reason,
      value: reason ?? '',
    });
  }
  const reasonDraft = reasonDraftState.trackUri === row.track.trackUri &&
    reasonDraftState.savedReason === reason
    ? reasonDraftState.value
    : reason ?? '';
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: row.rowKey, disabled });

  const dragStyle: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  };

  const artistLabel =
    row.track.artistNames.length === 0
      ? 'アーティスト不明'
      : row.track.artistNames.join('、');

  return (
    <li ref={setNodeRef} data-testid="playlist-row" style={{ ...rowStyle, ...dragStyle }}>
      <div style={rowHeadingStyle}>
        <button
          type="button"
          data-testid="playlist-row-drag"
          aria-label={`「${row.track.trackName}」をドラッグして並び替え`}
          disabled={disabled}
          {...attributes}
          {...listeners}
          style={dragHandleStyle}
        >
          ⠿
        </button>
        <span style={indexNumberStyle}>{index + 1}.</span>
        <span
          data-testid="playlist-row-name"
          title={row.track.trackName}
          style={trackNameStyle}
        >
          {row.track.trackName}
        </span>
        <div style={rowActionsStyle}>
          {nowPlaying && (
            <Badge tone="info" testId="playlist-row-now-playing">
              再生中
            </Badge>
          )}
          <Button
            tone="ghost"
            size="xs"
            testId={`playlist-row-play-${index}`}
            onClick={() => {
              onPlay(row.track.trackUri);
            }}
            aria-label="この曲から再生する"
            title="この曲から再生する"
          >
            <PlayIcon size={16} />
          </Button>
          <Button
            tone="danger"
            size="xs"
            testId="playlist-row-remove"
            disabled={disabled}
            onClick={() => {
              onRemove(row.rowKey);
            }}
          >
            削除
          </Button>
        </div>
      </div>
      <div style={trackMetaStyle}>
        <span data-testid="playlist-row-artists" style={metaCellStyle}>
          {artistLabel}
        </span>
        <span data-testid="playlist-row-album" style={metaCellStyle}>
          {row.track.albumName}
        </span>
      </div>
      <div style={reasonRowStyle}>
        <input
          type="text"
          aria-label="選曲理由"
          placeholder="選曲理由(空にして保存すると削除)"
          value={reasonDraft}
          onChange={(event) => {
            setReasonDraftState({ trackUri: row.track.trackUri, savedReason: reason, value: event.target.value });
          }}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.nativeEvent.isComposing &&
              // 古い WebKit では変換中の判定に keyCode が必要。
              // eslint-disable-next-line @typescript-eslint/no-deprecated
              event.nativeEvent.keyCode !== 229 &&
              reasonDraft.trim() !== (reason ?? '')
            ) {
              onSaveReason(row.track.trackUri, reasonDraft);
            }
          }}
          style={reasonInputStyle}
        />
        <Button
          tone="secondary"
          size="xs"
          disabled={reasonSaving || reasonDraft.trim() === (reason ?? '')}
          loading={reasonSaving}
          onClick={() => {
            onSaveReason(row.track.trackUri, reasonDraft);
          }}
        >
          保存
        </Button>
      </div>
    </li>
  );
};
