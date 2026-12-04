import type { BgmStatusDTO } from '@/application/bgm-playback-read-contract';
import type { BgmPlayerGateway, BgmPlayerStatus } from '@/application/bgm-player-gateway';
import type { BgmStatusChange } from '@/application/bgm-status-change';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import { isolateAppMetrics, type AppMetrics } from '@/infrastructure/metrics/app-metrics';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

// schemas/bgmStatus.json の default と一致(unconfigured リセット・初期状態の合成元)。
export const BGM_STATUS_DEFAULT = {
  configured: false,
  connected: false,
  playbackState: 'stopped',
  nowPlaying: null,
  volumePercent: 0,
  streamPort: 0,
} as const satisfies BgmStatusDTO;

type BgmStatusProjectorLogger = { readonly warn: (message: string) => void };

type BgmStatusProjectorDeps = ErrorReportingDeps & {
  readonly metrics: AppMetrics;
  // 射影出力先(本 projector が書き換える唯一の Replicant)。
  readonly bgmStatusReplicant: ReplicantValueStore<BgmStatusDTO>;
  // PCM 配信 WebSocket ポート(configured の固定値・射影中は不変)。
  readonly streamPort: number;
  readonly logger?: BgmStatusProjectorLogger;
};

export type BgmStatusProjector = {
  // 初期状態(configured:true・connected:false・stopped・null・0・streamPort)を 1 回発行する。
  readonly start: () => void;
  // events-client の型付きイベントを状態へ写像する。
  readonly handleEvent: (event: BgmStatusChange) => void;
  // WS 接続状態を更新する(切断→false・再接続→true)。
  readonly setConnected: (connected: boolean) => void;
  readonly synchronize: (fetchStatus: BgmPlayerGateway['fetchStatus']) => Promise<void>;
};

type PendingSynchronization = {
  readonly request: symbol;
  readonly changes: Partial<BgmPlayerStatus>;
};

const clampVolumePercent = (value: number): number =>
  Math.max(0, Math.min(100, Math.round(value)));

// 状態から新規の完全なオブジェクトを合成する(参照は毎回変わる・nowPlaying も複製し独立させる)。
const buildDto = (state: BgmStatusDTO): BgmStatusDTO => ({
  configured: state.configured,
  connected: state.connected,
  playbackState: state.playbackState,
  nowPlaying:
    state.nowPlaying === null
      ? null
      : {
          trackUri: state.nowPlaying.trackUri,
          trackName: state.nowPlaying.trackName,
          albumName: state.nowPlaying.albumName,
          artistNames: [...state.nowPlaying.artistNames],
        },
  volumePercent: clampVolumePercent(state.volumePercent),
  streamPort: state.streamPort,
});

export const createBgmStatusProjector = (
  deps: BgmStatusProjectorDeps,
): BgmStatusProjector => {
  const metrics = isolateAppMetrics(deps.metrics);
  const synchronizationRef: MutableRef<PendingSynchronization | undefined> = { current: undefined };
  const stateRef: MutableRef<BgmStatusDTO> = {
    current: {
      configured: true,
      connected: false,
      playbackState: 'stopped',
      nowPlaying: null,
      volumePercent: 0,
      streamPort: deps.streamPort,
    },
  };

  // 状態を更新し、新規の完全なオブジェクトを Replicant へ発行する。例外は logger.warn に潰す
  // (schema violation・書込例外で配信を止めない)。
  const publish = (next: BgmStatusDTO): void => {
    const uri = next.nowPlaying?.trackUri;
    if (uri !== undefined && uri !== '' && uri !== stateRef.current.nowPlaying?.trackUri) {
      metrics.recordTrackChange();
    }
    // eslint-disable-next-line functional/immutable-data -- 内部状態: 合成元 state の更新(再代入を 1 箇所に閉じ込め)
    stateRef.current = next;
    try {
      // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant API は .value への代入で永続化する仕様(外部 SDK 境界)
      deps.bgmStatusReplicant.value = buildDto(next);
    } catch (cause) {
      reportSafely(deps.errorReporter, cause, 'bgm-status-projector');
      const message = cause instanceof Error ? cause.message : String(cause);
      deps.logger?.warn(`bgm-status-projector: 射影中に想定外例外 ${message}`);
    }
  };

  return {
    start: (): void => {
      publish(stateRef.current);
    },
    handleEvent: (event): void => {
      const pending = synchronizationRef.current;
      if (pending !== undefined) {
        // eslint-disable-next-line functional/immutable-data -- 要求の可変状態は専用セルに閉じ込める
        synchronizationRef.current = { ...pending, changes: { ...pending.changes, ...event } };
      }
      if ('playbackState' in event) metrics.observePlayback(event.playbackState);
      publish({ ...stateRef.current, ...event });
    },
    setConnected: (connected): void => {
      publish({ ...stateRef.current, connected });
    },
    synchronize: (fetchStatus): Promise<void> => {
      const request = Symbol();
      // eslint-disable-next-line functional/immutable-data -- 要求の可変状態は専用セルに閉じ込める
      synchronizationRef.current = { request, changes: {} };
      const finish = (): void => {
        if (synchronizationRef.current?.request !== request) return;
        // eslint-disable-next-line functional/immutable-data -- 要求の可変状態は専用セルに閉じ込める
        synchronizationRef.current = undefined;
      };
      try {
        return fetchStatus().then((result) => {
          const pending = synchronizationRef.current;
          if (pending?.request !== request) return;
          finish();
          if (!result.success) return;
          const next: BgmStatusDTO = {
            ...stateRef.current,
            playbackState: result.data.playbackState,
            volumePercent: result.data.volumePercent,
            nowPlaying: result.data.nowPlaying,
            ...pending.changes,
          };
          metrics.observePlayback(next.playbackState);
          publish(next);
        }, finish);
      } catch {
        finish();
        return Promise.resolve();
      }
    },
  };
};
