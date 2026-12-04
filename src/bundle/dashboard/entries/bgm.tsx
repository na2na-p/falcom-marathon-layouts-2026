import type { ReactElement } from 'react';

import { bgmBarFrameOnlyRead } from '@/application/bgm-overlay-frame-contract';
import { bgmPlaybackModesRead, bgmStatusRead } from '@/application/bgm-playback-read-contract';
import { bgmTrackReasonsRead } from '@/application/bgm-track-reason-read-contract';
import { spotifyLinkRead } from '@/application/spotify-link-read-contract';
import { PanelShell } from '@/bundle/dashboard/components/PanelShell';
import { useReplicant } from '@/bundle/dashboard/hooks/use-replicant';
import { sendMessage } from '@/bundle/dashboard/lib/dashboard-send-message';
import { declareReplicant } from '@/bundle/dashboard/lib/declare-replicant';
import { mountPanel } from '@/bundle/dashboard/lib/mount-panel';
import { BgmControlSection } from '@/bundle/dashboard/sections/bgm-control';
import { SpotifyPlaylistSection } from '@/bundle/dashboard/sections/spotify-playlist';

// BGM 操作 panel (待機画面 BGM の再生制御 + プレイリスト編集)。
// 関心: bgmStatus と spotifyLink を購読し、再生系 (BgmControlSection) とプレイリスト系
// (SpotifyPlaylistSection) へ流し込む。書込は sendMessage 経由の bgm:* / spotify:* のみ。
// 2 系統は独立で、Spotify 連携の未設定・失敗は再生操作へ波及しない。
const bgmStatusReplicant = bgmStatusRead.declare(declareReplicant);
const bgmBarFrameOnlyReplicant =
  bgmBarFrameOnlyRead.declare(declareReplicant);
const bgmPlaybackModesReplicant = bgmPlaybackModesRead.declare(declareReplicant);
const spotifyLinkReplicant = spotifyLinkRead.declare(declareReplicant);
const bgmTrackReasonsReplicant =
  bgmTrackReasonsRead.declare(declareReplicant);

const BgmPanel = (): ReactElement => {
  const bgmStatus = useReplicant(bgmStatusReplicant);
  const bgmBarFrameOnly = useReplicant(bgmBarFrameOnlyReplicant);
  const bgmPlaybackModes = useReplicant(bgmPlaybackModesReplicant);
  const spotifyLink = useReplicant(spotifyLinkReplicant);
  const trackReasons = useReplicant(bgmTrackReasonsReplicant);
  return (
    <>
      <BgmControlSection
        sendMessage={sendMessage}
        bgmStatus={bgmStatus}
        bgmPlaybackModes={bgmPlaybackModes}
        bgmBarFrameOnly={bgmBarFrameOnly}
      />
      <SpotifyPlaylistSection
        sendMessage={sendMessage}
        spotifyLink={spotifyLink}
        nowPlayingTrackUri={bgmStatus?.nowPlaying?.trackUri}
        trackReasons={trackReasons}
      />
    </>
  );
};

mountPanel(
  <PanelShell>
    <BgmPanel />
  </PanelShell>,
);
