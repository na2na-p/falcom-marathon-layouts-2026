
import type { DragEndEvent } from '@dnd-kit/core';
import { DndContext, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import type { ReactElement } from 'react';
import { useCallback, useMemo, useState } from 'react';

import { bgmPlayTrackMessage, bgmSetTrackReasonMessage } from '@/application/bgm-control-contract';
import type { BgmTrackReasonsDTO } from '@/application/bgm-track-reason-read-contract';
import type { MessageTransport } from '@/application/message-operation';
import { spotifyBeginAuthMessage } from '@/application/spotify-authorization-contract';
import type { SpotifyLinkDTO } from '@/application/spotify-link-read-contract';
import type { SpotifyTrackDTO } from '@/application/spotify-playlist-contract';
import { spotifyCommitPlaylistMessage, spotifyFetchPlaylistMessage } from '@/application/spotify-playlist-contract';
import { AckBanner } from '@/bundle/dashboard/components/AckBanner';
import { Button } from '@/bundle/dashboard/components/Button';
import { Section, SubArea } from '@/bundle/dashboard/components/Section';
import { useMessageOperation } from '@/bundle/dashboard/hooks/use-send-message';
import { useSpotifyTrackSearch } from '@/bundle/dashboard/hooks/use-spotify-track-search';
import { spacing } from '@/bundle/dashboard/lib/theme';
import { AuthorizationArea } from '@/bundle/dashboard/sections/spotify-playlist/AuthorizationArea';
import { PlaylistPendingBar } from '@/bundle/dashboard/sections/spotify-playlist/PlaylistPendingBar';
import { TrackRow } from '@/bundle/dashboard/sections/spotify-playlist/TrackRow';
import { TrackSearchArea } from '@/bundle/dashboard/sections/spotify-playlist/TrackSearchArea';
import { decideTrackDrop } from '@/bundle/dashboard/sections/spotify-playlist/decide-track-drop';
import { evaluateSpotifyLink } from '@/bundle/dashboard/sections/spotify-playlist/link-status';
import { parseConflictLatest } from '@/bundle/dashboard/sections/spotify-playlist/parse-playlist-view';
import { PlaylistCommitSession } from '@/bundle/dashboard/sections/spotify-playlist/playlist-commit-session';
import {
  describePlaylistDiff,
  diffPlaylist,
  hasPlaylistChange,
} from '@/bundle/dashboard/sections/spotify-playlist/playlist-diff';
import type { PlaylistDraft } from '@/bundle/dashboard/sections/spotify-playlist/playlist-draft';
import {
  appendTrack,
  discardWorking,
  emptyDraft,
  loadBase,
  removeRow,
  reorderWorking,
  replaceBase,
  trackUrisOf,
} from '@/bundle/dashboard/sections/spotify-playlist/playlist-draft';
import {
  captionStyle,
  metaCellStyle,
  noticeStyle,
  scrollableListStyle,
} from '@/bundle/dashboard/sections/spotify-playlist/styles';
import { isOk } from '@/domain/shared/result';

// BGM パネル内の「プレイリスト」領域。
// 関心: spotifyLink(購読のみ)を映した認可導線と、曲一覧の参照 / 並べ替え / 削除 / 追加を
// 「プレビュー → 確定」で安全に行うことに限定する。
//
// 再生系(bgm-control)とは領域も購読も分離する。Spotify 連携の未設定・未認可・通信失敗が
// 再生操作へ波及しないよう、本セクションは bgmStatus を再生中曲の照合(読み取り)にしか使わない。
// 例外は曲行の「この曲から再生する」で、bgm:playTrack を送る(状態は bgmStatus 側の射影に任せる)。
//
// 編集は base(取得済み)と working(編集中)の 2 本立てで持つ。反映が競合・途中失敗した場合は
// base だけを最新へ差し替え working を保持する(オペレーターの編集内容を勝手に捨てない)。

const CONFLICT_NOTICE =
  '他の場所で編集されています。最新状態を確認して再度確定してください';
const INCOMPLETE_NOTICE =
  '反映が完了していません。未確定の変更が残っています';

type SpotifyPlaylistSectionProps = {
  readonly sendMessage: MessageTransport;
  readonly spotifyLink: SpotifyLinkDTO | undefined;
  // bgmStatus.nowPlaying.trackUri。再生中の曲を一覧上で識別するためだけに使う。
  readonly nowPlayingTrackUri: string | undefined;
  readonly trackReasons: BgmTrackReasonsDTO | undefined;
};

export const SpotifyPlaylistSection = ({
  sendMessage,
  spotifyLink,
  nowPlayingTrackUri,
  trackReasons,
}: SpotifyPlaylistSectionProps): ReactElement => {
  const beginAuth = useMessageOperation(
    sendMessage,
    spotifyBeginAuthMessage,
  );
  const fetchPlaylist = useMessageOperation(
    sendMessage,
    spotifyFetchPlaylistMessage,
  );
  const commitPlaylist = useMessageOperation(
    sendMessage,
    spotifyCommitPlaylistMessage,
  );
  const playTrack = useMessageOperation(
    sendMessage,
    bgmPlayTrackMessage,
  );
  const saveTrackReason = useMessageOperation(sendMessage, bgmSetTrackReasonMessage);

  const [draft, setDraft] = useState<PlaylistDraft>(emptyDraft);
  // 確定の失敗種別に応じた案内(競合 / 途中失敗)。成功・再読込で消す。
  const [commitNotice, setCommitNotice] = useState<string | null>(null);
  // ポップアップがブロックされて認可ページを開けなかったときの認可 URL(自力で開いてもらう導線)。
  const [blockedAuthorizeUrl, setBlockedAuthorizeUrl] = useState<string | null>(
    null,
  );

  const status = evaluateSpotifyLink({
    link: spotifyLink,
    nowMs: Date.now(),
  });

  const trackSearch = useSpotifyTrackSearch(sendMessage);

  const base = draft.base;
  const diff = useMemo(
    () =>
      diffPlaylist(
        base === null ? [] : base.items.map((track) => track.trackUri),
        trackUrisOf(draft.working),
      ),
    [base, draft.working],
  );
  const changed = base !== null && hasPlaylistChange(diff);

  const sendFetch = fetchPlaylist.send;
  // base だけを最新へ入れ替える(競合・途中失敗の後始末)。working は保持する。
  const refreshBaseOnly = useCallback(async (): Promise<void> => {
    const latest = await sendFetch(undefined);
    if (!isOk(latest)) return;
    setDraft((current) => replaceBase(current, latest.data));
  }, [sendFetch]);

  const handleBeginAuth = async (): Promise<void> => {
    setBlockedAuthorizeUrl(null);
    // origin はそのまま渡す(redirect URI の正規化とパス付与は extension 側で行う)。
    const started = await beginAuth.send({ origin: window.location.origin });
    if (!isOk(started)) return;
    const opened = window.open(
      started.data.authorizeUrl,
      '_blank',
      'noopener,noreferrer',
    );
    // ポップアップブロック時は null が返る。認可 URL は 1 回きりの使い捨てで再取得もできるが、
    // ブラウザ設定を変えさせる前に「自分で開ける」導線を出す方が配信直前の復旧が速い。
    if (opened === null) setBlockedAuthorizeUrl(started.data.authorizeUrl);
  };

  const handleLoad = async (): Promise<void> => {
    setCommitNotice(null);
    const loaded = await sendFetch(undefined);
    if (!isOk(loaded)) return;
    setDraft((current) => loadBase(current, loaded.data));
  };

  const handleAdd = (track: SpotifyTrackDTO): void => {
    setDraft((current) => appendTrack(current, track));
  };

  const handleRemove = (rowKey: string): void => {
    setDraft((current) => removeRow(current, rowKey));
  };

  const sendPlayTrack = playTrack.send;
  const handlePlay = useCallback(
    (trackUri: string): void => {
      void sendPlayTrack({ trackUri });
    },
    [sendPlayTrack],
  );
  const sendReason = saveTrackReason.send;
  const handleSaveReason = useCallback(
    (trackUri: string, reason: string): void => {
      void sendReason({ trackUri, reason });
    },
    [sendReason],
  );

  const handleDiscard = (): void => {
    setCommitNotice(null);
    setDraft(discardWorking);
  };

  const handleDragEnd = (event: DragEndEvent): void => {
    const decision = decideTrackDrop({
      rows: draft.working,
      activeId: String(event.active.id),
      overId: event.over === null ? undefined : String(event.over.id),
    });
    if (decision.kind === 'noop') return;
    setDraft((current) => reorderWorking(current, decision.rows));
  };

  const handleCommit = async (): Promise<void> => {
    const session = PlaylistCommitSession.begin(draft);
    if (session === undefined) return;
    setCommitNotice(null);
    const committed = await commitPlaylist.send(session.payload);
    if (isOk(committed)) {
      setDraft((current) => session.complete(current, committed.data.snapshotId));
      return;
    }
    if (committed.error.code === 'CONFLICT') {
      setCommitNotice(CONFLICT_NOTICE);
      const latest = parseConflictLatest(committed.error.details);
      if (latest !== undefined) {
        setDraft((current) => replaceBase(current, latest));
        return;
      }
      await refreshBaseOnly();
      return;
    }
    setCommitNotice(INCOMPLETE_NOTICE);
    await refreshBaseOnly();
  };

  // PointerSensor の activationConstraint: distance=4 で、行内の削除ボタン等の通常クリックが
  // ドラッグ開始扱いにならないようにする(進行パネルと同条件)。
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
  );

  return (
    <Section
      testId="section-spotify-playlist"
      title="プレイリスト"
      subtitle="待機画面 BGM のプレイリストを確認し、並べ替え・削除・追加を「確定する」で反映します"
    >
      <AuthorizationArea
        status={status}
        beginAuthState={beginAuth.state}
        beginAuthInFlight={beginAuth.inFlight}
        blockedAuthorizeUrl={blockedAuthorizeUrl}
        onBeginAuth={() => void handleBeginAuth()}
      />
      {status.configured && (
        <>
          {!status.usable && (
            <div data-testid="playlist-guard" style={noticeStyle('warning')}>
              Spotify の認可が有効でないため、曲一覧の確認と編集はできません。認可してから操作してください
            </div>
          )}
          <div style={{ display: 'flex', gap: spacing.sm, flexWrap: 'wrap' }}>
            <Button
              tone="secondary"
              size="sm"
              testId="playlist-load"
              disabled={!status.usable}
              loading={fetchPlaylist.inFlight}
              onClick={() => void handleLoad()}
            >
              {base === null ? '読み込む' : '再読込'}
            </Button>
          </div>
          {/* 反映の失敗通知が出ている間は読込の ack を出さない。反映失敗の後始末で走る自動再取得
              (refreshBaseOnly)は手動読込と同じ経路のため、「一覧を読み込みました」が失敗通知と
              並んで表示され、反映まで成功したように読めてしまう。読込の失敗は失敗通知が消えた後の
              再読込で改めて示す。 */}
          {commitNotice === null && (
            <AckBanner
              state={fetchPlaylist.state}
              renderSuccess={(view) => `一覧を読み込みました（${view.totalCount} 曲）`}
            />
          )}
          {base === null ? (
            <p data-testid="playlist-not-loaded" style={captionStyle}>
              曲一覧はまだ読み込んでいません
            </p>
          ) : (
            <>
              <PlaylistPendingBar
                hasChange={changed}
                summary={describePlaylistDiff(diff)}
                onCommit={() => void handleCommit()}
                onDiscard={handleDiscard}
                commitInFlight={commitPlaylist.inFlight}
              />
              {commitNotice !== null && (
                <div data-testid="playlist-commit-notice" style={noticeStyle('warning')}>
                  {commitNotice}
                </div>
              )}
              <AckBanner state={commitPlaylist.state} />
              <SubArea title={base.name}>
                <span data-testid="playlist-count" style={metaCellStyle}>
                  取得時 {base.totalCount} 曲 / 編集中 {draft.working.length} 曲
                </span>
                {draft.working.length === 0 ? (
                  <p data-testid="playlist-rows-empty" style={captionStyle}>
                    曲がありません
                  </p>
                ) : (
                  <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
                    <SortableContext
                      items={draft.working.map((row) => row.rowKey)}
                      strategy={verticalListSortingStrategy}
                    >
                      <ul data-testid="playlist-rows" style={scrollableListStyle}>
                        {draft.working.map((row, index) => (
                          <TrackRow
                            key={row.rowKey}
                            row={row}
                            index={index}
                            nowPlaying={
                              nowPlayingTrackUri !== undefined &&
                              nowPlayingTrackUri !== '' &&
                              nowPlayingTrackUri === row.track.trackUri
                            }
                            disabled={!status.usable}
                            onRemove={handleRemove}
                            onPlay={handlePlay}
                            reason={trackReasons?.entries.find((entry) => entry.trackUri === row.track.trackUri)?.reason}
                            onSaveReason={handleSaveReason}
                            reasonSaving={saveTrackReason.inFlight}
                          />
                        ))}
                      </ul>
                    </SortableContext>
                  </DndContext>
                )}
                <AckBanner state={playTrack.state} />
                {saveTrackReason.state.kind === 'settled' && !saveTrackReason.state.result.success && (
                  <AckBanner state={saveTrackReason.state} />
                )}
              </SubArea>
              <TrackSearchArea
                query={trackSearch.query}
                results={trackSearch.results}
                searchState={trackSearch.searchState}
                onQueryChange={trackSearch.setQuery}
                disabled={!status.usable}
                onAdd={handleAdd}
              />
            </>
          )}
        </>
      )}
    </Section>
  );
};
