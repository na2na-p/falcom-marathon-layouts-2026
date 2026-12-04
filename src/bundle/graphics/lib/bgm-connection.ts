import type { BgmStatusDTO } from '@/application/bgm-playback-read-contract';

// 待機画面 BGM の PCM 配信 WebSocket への接続判定と再接続バックオフ(純関数)。
// 接続の実行(WebSocket 生成・AudioContext)は bgm-audio.ts が担い、本モジュールは
// 「接続すべきか」「どこへ」「次はいつ再試行するか」の判断だけを持つ。

// 接続条件: BGM サブシステムが起動済み(configured)かつ配信ポートが確定(streamPort > 0)。
// connected(go-librespot 側の接続状態)は条件に含めない。配信サーバ自体は稼働しており、
// 停止中は無音チャンクが来ないだけで、購読を維持したほうが復帰が速いため。
export const shouldConnectBgmStream = (
  status: BgmStatusDTO | undefined,
): boolean =>
  status !== undefined && status.configured && status.streamPort > 0;

// URL 導出に必要な location 相当の値(window.location のサブセット・純関数化のため引数化)。
type BgmStreamLocation = {
  readonly protocol: string;
  readonly host: string;
  readonly hostname: string;
};

// 接続先 URL の導出。配信経路が 2 通りあるため location の protocol で分岐する。
//   - https 配信(本番 k8s・Gateway 経由): 同一オリジンの固定パス wss://<host>/bgm-pcm へ。
//     HTTPRoute の PathPrefix /bgm-pcm が relay(9091)へ振り分け、Traefik が WS upgrade を透過する。
//     ポート番号は URL に載せない(443 で同一オリジン)。
//   - http 配信(ローカル docker): relay の 9091 へ ws://<hostname>:<streamPort> で直結する。
// graphics は NodeCG と同一ホストから配信されるため host / hostname を共有する。
export const resolveBgmStreamUrl = (
  location: BgmStreamLocation,
  streamPort: number,
): string =>
  location.protocol === 'https:'
    ? `wss://${location.host}/bgm-pcm`
    : `ws://${location.hostname}:${streamPort}`;

const RECONNECT_BASE_MS = 1000;

const RECONNECT_MAX_MS = 30_000;

// 切断時の再接続バックオフ: 1 秒起点の指数(1, 2, 4, ...秒)・上限 30 秒・無限リトライ。
// attempt は 0 起点の連続失敗回数。負や小数が来ても壊れないよう安全側へ丸める
// (2 ** attempt が Infinity へ発散しても Math.min が上限へ抑える)。
export const computeReconnectDelayMs = (attempt: number): number =>
  Math.min(
    RECONNECT_BASE_MS * 2 ** Math.max(0, Math.floor(attempt)),
    RECONNECT_MAX_MS,
  );
