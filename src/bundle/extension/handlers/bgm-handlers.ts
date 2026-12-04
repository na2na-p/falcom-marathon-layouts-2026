// bgm:* ハンドラ(dashboard → extension)。待機画面 BGM の再生制御を受け、gateway を叩いて
// ack で Result を返す(既存 handlers の ack 慣行に合わせ ack data は {applied:boolean} の最小形)。
//
// 判定は Replicant(stale になり得る)ではなく gateway.fetchStatus() のライブ値で行う。
// BGM の失敗はいかなる場合も他機能(スケジュール・タイマー・ミラー等)へ波及させない(触れもしない)。
// BGM 未設定(プレイリスト URI 不在)時は再生系 handler が VALIDATION を返す。
// 例外は bgm:setBarFrameOnly で、再生経路が死んでいるときの代替表示スイッチのため未設定でも動作させる。

import type { BgmApplied } from '@/application/bgm-control-contract';
import {
  bgmPlayMessage,
  bgmStopMessage,
  bgmNextMessage,
  bgmPrevMessage,
  bgmPlayTrackMessage,
  bgmSetVolumeMessage,
  bgmSetRepeatMessage,
  bgmSetShuffleMessage,
  bgmSetTrackReasonMessage,
} from '@/application/bgm-control-contract';
import { bgmSetBarFrameOnlyMessage } from '@/application/bgm-overlay-frame-contract';
import type { BgmBarFrameOnlyDTO } from '@/application/bgm-overlay-frame-contract';
import type { BgmPlayerGateway } from '@/application/bgm-player-gateway';
import type { PlayBgmTrackUseCase } from '@/application/play-bgm-track-use-case';
import type { PlayBgmUseCase } from '@/application/play-bgm-use-case';
import type { SetBgmTrackReasonUseCase } from '@/application/set-bgm-track-reason-use-case';
import type { UpdateBgmPlaybackModeUseCase } from '@/application/update-bgm-playback-mode-use-case';
import type { AckLike } from '@/bundle/extension/respond';
import { catchInternal, respondAck } from '@/bundle/extension/respond';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, isOk, ok } from '@/domain/shared/result';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import { isolateAppMetrics, type AppMetrics } from '@/infrastructure/metrics/app-metrics';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

type BgmHandlerDeps = ErrorReportingDeps & {
  readonly metrics: AppMetrics;
  readonly gateway: BgmPlayerGateway;
  // 設定プレイリスト URI。未設定(undefined)は BGM 未設定を表し全 handler が VALIDATION を返す。
  readonly playlistUri?: string;
};

const APPLIED: BgmApplied = { applied: true };

const notConfigured = (): Result<BgmApplied, AppError> =>
  err(
    appError(
      'VALIDATION',
      'BGM が未設定です(BGM_PLAYLIST_URI を確認してください)',
    ),
  );

// bgm:play。ライブ状態が paused なら resume・それ以外は play(uri)。resume 失敗は play(uri) へフォールバック。
export const createBgmPlayHandler =
  (deps: ErrorReportingDeps & {
    readonly metrics: AppMetrics;
    readonly playBgmUseCase: PlayBgmUseCase;
  }) =>
  async (_payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(() => deps.playBgmUseCase.execute(), bgmPlayMessage.name, deps.errorReporter);
    if (isOk(result)) isolateAppMetrics(deps.metrics).recordPlaybackRequest(true);
    respondAck(ack, result);
  };

// bgm:stop。pause() で停止する(再生位置保持・位置リセットはしない)。
export const createBgmStopHandler =
  (deps: BgmHandlerDeps) =>
  async (_payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(() => executeStop(deps), bgmStopMessage.name, deps.errorReporter);
    if (isOk(result)) isolateAppMetrics(deps.metrics).recordPlaybackRequest(false);
    respondAck(ack, result);
  };

const executeStop = async (
  deps: BgmHandlerDeps,
): Promise<Result<BgmApplied, AppError>> => {
  if (deps.playlistUri === undefined) return notConfigured();
  const paused = await deps.gateway.pause();
  if (isErr(paused)) return paused;
  return ok(APPLIED);
};

// bgm:next。next() で次の曲へスキップする。
export const createBgmNextHandler =
  (deps: BgmHandlerDeps) =>
  async (_payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(() => executeNext(deps), bgmNextMessage.name, deps.errorReporter);
    respondAck(ack, result);
  };

const executeNext = async (
  deps: BgmHandlerDeps,
): Promise<Result<BgmApplied, AppError>> => {
  if (deps.playlistUri === undefined) return notConfigured();
  const skipped = await deps.gateway.next();
  if (isErr(skipped)) return skipped;
  return ok(APPLIED);
};

// bgm:prev。previous() で前の曲へ戻す。
export const createBgmPrevHandler =
  (deps: BgmHandlerDeps) =>
  async (_payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(() => executePrev(deps), bgmPrevMessage.name, deps.errorReporter);
    respondAck(ack, result);
  };

const executePrev = async (
  deps: BgmHandlerDeps,
): Promise<Result<BgmApplied, AppError>> => {
  if (deps.playlistUri === undefined) return notConfigured();
  const skipped = await deps.gateway.previous();
  if (isErr(skipped)) return skipped;
  return ok(APPLIED);
};

// bgm:playTrack。payload {trackUri} を検証し、設定済みプレイリストを文脈にしてその曲から再生する。
// 曲 URI 以外(プレイリスト/アルバム等)を文脈なしで鳴らすと以降の曲送りが効かなくなるため、
// 接頭辞まで含めて弾く。

export const createBgmPlayTrackHandler =
  (deps: ErrorReportingDeps & {
    readonly metrics: AppMetrics;
    readonly playBgmTrackUseCase: PlayBgmTrackUseCase;
    readonly playlistUri: string | undefined;
  }) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(
      () => executePlayTrack(deps, payload),
      bgmPlayTrackMessage.name,
      deps.errorReporter,
    );
    if (isOk(result)) isolateAppMetrics(deps.metrics).recordPlaybackRequest(true);
    respondAck(ack, result);
  };

const executePlayTrack = async (
  deps: Parameters<typeof createBgmPlayTrackHandler>[0],
  payload: unknown,
): Promise<Result<BgmApplied, AppError>> => {
  if (deps.playlistUri === undefined) return notConfigured();
  const parsed = bgmPlayTrackMessage.parse(payload);
  if (isErr(parsed)) return parsed;
  return deps.playBgmTrackUseCase.execute(parsed.data.trackUri);
};

// bgm:setVolume。payload {volumePercent} を検証(整数 0..100 以外は VALIDATION)して gateway へ渡す。

export const createBgmSetVolumeHandler =
  (deps: BgmHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(
      () => executeSetVolume(deps, payload),
      bgmSetVolumeMessage.name,
      deps.errorReporter,
    );
    respondAck(ack, result);
  };

const executeSetVolume = async (
  deps: BgmHandlerDeps,
  payload: unknown,
): Promise<Result<BgmApplied, AppError>> => {
  if (deps.playlistUri === undefined) return notConfigured();
  const parsed = bgmSetVolumeMessage.parse(payload);
  if (isErr(parsed)) return parsed;
  const applied = await deps.gateway.setVolume(parsed.data.volumePercent);
  if (isErr(applied)) return applied;
  return ok(APPLIED);
};

type BgmSetTrackReasonHandlerDeps = ErrorReportingDeps & {
  readonly setBgmTrackReasonUseCase: SetBgmTrackReasonUseCase;
  readonly logger?: { readonly warn: (message: string) => void };
};

export const createBgmSetTrackReasonHandler =
  (deps: BgmSetTrackReasonHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(
      () => Promise.resolve(executeSetTrackReason(deps, payload)),
      bgmSetTrackReasonMessage.name,
      deps.errorReporter,
    );
    respondAck(ack, result);
  };

const executeSetTrackReason = (
  deps: BgmSetTrackReasonHandlerDeps,
  payload: unknown,
): Result<BgmApplied, AppError> => {
  const parsed = bgmSetTrackReasonMessage.parse(payload);
  if (isErr(parsed)) return parsed;
  try {
    return deps.setBgmTrackReasonUseCase.execute(parsed.data.trackUri, parsed.data.reason);
  } catch (cause) {
    reportSafely(deps.errorReporter, cause, 'bgm-handlers');
    const message = cause instanceof Error ? cause.message : String(cause);
    deps.logger?.warn(`bgm-handlers: bgmTrackReasons の書込失敗 ${message}`);
    return err(appError('EXTERNAL', 'bgmTrackReasons の Replicant 書込に失敗しました', cause));
  }
};

// bgm:setBarFrameOnly。再生系(gateway / playlistUri)には一切依存せず Replicant へ書くだけの
// フェイルセーフスイッチ。BGM 未設定・go-librespot 停止中こそ使う操作のため、
// 他の bgm:* と違い notConfigured で弾かない。
type BgmSetBarFrameOnlyHandlerDeps = ErrorReportingDeps & {
  readonly bgmBarFrameOnlyReplicant: ReplicantValueStore<BgmBarFrameOnlyDTO>;
  // 任意ロガー(欠如時はサイレント)。
  readonly logger?: { readonly warn: (message: string) => void };
};

export const createBgmSetBarFrameOnlyHandler =
  (deps: BgmSetBarFrameOnlyHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(
      () => Promise.resolve(executeSetBarFrameOnly(deps, payload)),
      bgmSetBarFrameOnlyMessage.name,
      deps.errorReporter,
    );
    respondAck(ack, result);
  };

const executeSetBarFrameOnly = (
  deps: BgmSetBarFrameOnlyHandlerDeps,
  payload: unknown,
): Result<BgmApplied, AppError> => {
  const parsed = bgmSetBarFrameOnlyMessage.parse(payload);
  if (isErr(parsed)) return parsed;
  try {
    // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant API は .value への代入で永続化する仕様(外部 SDK 境界)
    deps.bgmBarFrameOnlyReplicant.value = { enabled: parsed.data.enabled };
  } catch (cause) {
    reportSafely(deps.errorReporter, cause, 'bgm-handlers');
    const message = cause instanceof Error ? cause.message : String(cause);
    deps.logger?.warn(`bgm-handlers: bgmBarFrameOnly の書込失敗 ${message}`);
    return err(
      appError(
        'EXTERNAL',
        'bgmBarFrameOnly の Replicant 書込に失敗しました',
        cause,
      ),
    );
  }
  return ok(APPLIED);
};

export const createBgmSetModeHandler =
  (deps: ErrorReportingDeps & {
    readonly updateBgmPlaybackModeUseCase: UpdateBgmPlaybackModeUseCase;
  }, mode: 'repeat' | 'shuffle') =>
  async (payload: unknown, ack: AckLike | undefined): Promise<void> => {
    const result = await catchInternal(async () => {
      const operation = mode === 'repeat' ? bgmSetRepeatMessage : bgmSetShuffleMessage;
      const parsed = operation.parse(payload);
      if (isErr(parsed)) return parsed;
      return deps.updateBgmPlaybackModeUseCase.execute(mode, parsed.data.enabled);
    }, mode === 'repeat' ? bgmSetRepeatMessage.name : bgmSetShuffleMessage.name, deps.errorReporter);
    respondAck(ack, result);
  };
