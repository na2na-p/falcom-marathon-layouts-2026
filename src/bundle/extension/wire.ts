
// extension の DI ワイヤリング。NodeCG ServerAPI から Replicant を宣言し、
// それらを源泉として Repository / Gateway / UseCase / Handler の依存ツリーを組み立てる。
// 「bootstrap で全 Repository/Gateway/UseCase の DI ワイヤリングを行う」方針に整合。
// 副作用(Replicant 宣言・Sheets クライアント生成)は本ファイル限定で、handlers/UseCases は純粋。
//
// Sheets gateway(MasterCatalog/LiveMirror)は環境変数で spreadsheetId を受け取る。
// 認証は GOOGLE_APPLICATION_CREDENTIALS の ADC を利用する(infrastructure 側の規約)。

import { AdvanceFromClosingUseCase } from '@/application/advance-from-closing-use-case';
import { AdvanceProgressUseCase } from '@/application/advance-progress-use-case';
import { BeginSpotifyAuthorizationUseCase } from '@/application/begin-spotify-authorization-use-case';
import {
  bgmSetTrackReasonMessage,
  bgmSetShuffleMessage,
  bgmSetRepeatMessage,
  bgmSetVolumeMessage,
  bgmPlayTrackMessage,
  bgmPrevMessage,
  bgmNextMessage,
  bgmStopMessage,
  bgmPlayMessage,
} from '@/application/bgm-control-contract';
import { bgmBarFrameOnlyRead, bgmSetBarFrameOnlyMessage } from '@/application/bgm-overlay-frame-contract';
import type { BgmStatusDTO } from '@/application/bgm-playback-read-contract';
import { bgmPlaybackModesRead, bgmStatusRead } from '@/application/bgm-playback-read-contract';
import { bgmTrackReasonsRead } from '@/application/bgm-track-reason-read-contract';
import { CompleteSpotifyAuthorizationUseCase } from '@/application/complete-spotify-authorization-use-case';
import { EditRunnerResultUseCase } from '@/application/edit-runner-result-use-case';
import { FinishRunnerUseCase } from '@/application/finish-runner-use-case';
import { ForfeitRunnerUseCase } from '@/application/forfeit-runner-use-case';
import {
  layoutDisplaySetMessage,
  performerAccountSetMessage,
  qrCodesSetMessage,
} from '@/application/graphics-display-settings-contract';
import {
  layoutDisplaySettingsRead,
  qrCodesRead,
  performerAccountDisplayRead,
} from '@/application/graphics-display-settings-read-contract';
import { ImportMasterAndReconcileScheduleUseCase } from '@/application/import-master-and-reconcile-schedule-use-case';
import { infoBarSetMessage } from '@/application/info-bar-settings-contract';
import { infoBarSettingsRead } from '@/application/info-bar-settings-read-contract';
import { InsertBackupUseCase } from '@/application/insert-backup-use-case';
import { LiveScheduleMirrorSynchronizer } from '@/application/live-schedule-mirror-synchronizer';
import type { LiveSchedulePublisher } from '@/application/live-schedule-publisher';
import { masterImportMessage } from '@/application/master-catalog-import-contract';
import { gameCatalogRead, scheduleEndingRead } from '@/application/master-catalog-read-contract';
import type { MasterCatalogSource } from '@/application/master-catalog-source';
import { MoveToGameUseCase } from '@/application/move-to-game-use-case';
import { OverridePrepTimeUseCase } from '@/application/override-prep-time-use-case';
import { OverrideScheduledTimeUseCase } from '@/application/override-scheduled-time-use-case';
import { PauseRunnerUseCase } from '@/application/pause-runner-use-case';
import { PlayBgmTrackUseCase } from '@/application/play-bgm-track-use-case';
import { PlayBgmUseCase } from '@/application/play-bgm-use-case';
import { PreviewScheduleGoToUseCase } from '@/application/preview-schedule-go-to-use-case';
import { RecalculateScheduledStartTimeUseCase } from '@/application/recalculate-scheduled-start-time-use-case';
import { ReorderEntriesUseCase } from '@/application/reorder-entries-use-case';
import type { ReplicantName, ReplicantValues } from '@/application/replicant-access-contract';
import { ResetAllRunnersUseCase } from '@/application/reset-all-runners-use-case';
import { ResumeRunnerUseCase } from '@/application/resume-runner-use-case';
import { ReturnBackupUseCase } from '@/application/return-backup-use-case';
import { RewindScheduleUseCase } from '@/application/rewind-schedule-use-case';
import { timerDisplayRead, activeRunRead } from '@/application/run-observation-contract';
import {
  masterResetAllMessage,
  masterStartAllMessage,
  runnerEditMessage,
  runnerFinishMessage,
  runnerForfeitMessage,
  runnerPauseResumeMessage,
  runnerStartMessage,
} from '@/application/runner-timing-contract';
import {
  scheduleAdvanceFromClosingMessage,
  scheduleGoToMessage,
  scheduleInsertBackupMessage,
  scheduleOverridePlanMessage,
  scheduleReorderMessage,
  scheduleReturnBackupMessage,
  scheduleSkipMessage,
} from '@/application/schedule-operation-contract';
import { liveScheduleRead } from '@/application/schedule-read-contract';
import { SetBgmTrackReasonUseCase } from '@/application/set-bgm-track-reason-use-case';
import { SkipEntryUseCase } from '@/application/skip-entry-use-case';
import { spotifyBeginAuthMessage } from '@/application/spotify-authorization-contract';
import { SPOTIFY_CALLBACK_PATH } from '@/application/spotify-authorization-redirect-uri';
import type { SpotifyConnectionRestorationPort } from '@/application/spotify-connection-restoration-port';
import { spotifyLinkRead } from '@/application/spotify-link-read-contract';
import {
  spotifyCommitPlaylistMessage,
  spotifySearchTracksMessage,
  spotifyFetchPlaylistMessage,
} from '@/application/spotify-playlist-contract';
import { StartOrResumeAllRunnersUseCase } from '@/application/start-or-resume-all-runners-use-case';
import { StartRunnerUseCase } from '@/application/start-runner-use-case';
import { UpdateBgmPlaybackModeUseCase } from '@/application/update-bgm-playback-mode-use-case';
import { UpdateInfoBarSettingsUseCase } from '@/application/update-info-bar-settings-use-case';
import {
  BGM_STATUS_DEFAULT,
  createBgmStatusProjector,
} from '@/bundle/extension/bgm-status-projector';
import {
  createBgmNextHandler,
  createBgmPlayHandler,
  createBgmPlayTrackHandler,
  createBgmPrevHandler,
  createBgmSetBarFrameOnlyHandler,
  createBgmSetModeHandler,
  createBgmSetTrackReasonHandler,
  createBgmSetVolumeHandler,
  createBgmStopHandler,
} from '@/bundle/extension/handlers/bgm-handlers';
import { createMasterImportHandler } from '@/bundle/extension/handlers/import-master-schedule-handler';
import { createInfoBarSetHandler } from '@/bundle/extension/handlers/infobar';
import {
  createMasterResetAllHandler,
  createMasterStartAllHandler,
} from '@/bundle/extension/handlers/master';
import {
  createRunnerEditHandler,
  createRunnerFinishHandler,
  createRunnerForfeitHandler,
  createRunnerPauseResumeHandler,
  createRunnerStartHandler,
} from '@/bundle/extension/handlers/runner';
import {
  createScheduleAdvanceFromClosingHandler,
  createScheduleGoToHandler,
  createScheduleInsertBackupHandler,
  createScheduleOverridePlanHandler,
  createScheduleReorderHandler,
  createScheduleReturnBackupHandler,
  createScheduleSkipHandler,
} from '@/bundle/extension/handlers/schedule';
import {
  createSpotifyBeginAuthHandler,
  createSpotifyCommitPlaylistHandler,
  createSpotifyFetchPlaylistHandler,
  createSpotifySearchTracksHandler,
} from '@/bundle/extension/handlers/spotify-handlers';
import { createLayoutDisplaySetHandler } from '@/bundle/extension/layout-display-settings-handler';
import { observeRecalculation } from '@/bundle/extension/observed-recalculation';
import { createPerformerAccountSetHandler } from '@/bundle/extension/performer-account-display-handler';
import { triggerProjectTimerDisplay } from '@/bundle/extension/project-timer-display-after-mutation';
import { createQrCodesSetHandler } from '@/bundle/extension/qr-codes-handler';
import type { AckLike } from '@/bundle/extension/respond';
import {
  readSheetsConfigFromEnv,
} from '@/bundle/extension/sheets-config-env';
import type { SpotifyCallbackHandler } from '@/bundle/extension/spotify-callback';
import { createSpotifyCallbackHandler } from '@/bundle/extension/spotify-callback';
import type { SpotifyLinkProjector } from '@/bundle/extension/spotify-link-projector';
import { createSpotifyLinkProjector } from '@/bundle/extension/spotify-link-projector';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { InfoBarSettingsRepository } from '@/domain/repository/info-bar-settings-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import { isAppError } from '@/domain/shared/app-error';
import type { RetryConfig as BgmRetryConfig } from '@/infrastructure/bgm/go-librespot-bgm-player-gateway';
import { createGoLibrespotBgmPlayerGateway } from '@/infrastructure/bgm/go-librespot-bgm-player-gateway';
import { createGoLibrespotEventsClient } from '@/infrastructure/bgm/go-librespot-events-client';
import { createPcmRelay } from '@/infrastructure/bgm/pcm-relay';
import { createUnconfiguredBgmPlayerGateway } from '@/infrastructure/bgm/unconfigured-bgm-player-gateway';
import type { ErrorReporter, ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import {
  createLiveMirrorGateway,
  createSheetsValuesWriter,
} from '@/infrastructure/live-mirror/google-sheets-live-mirror-gateway';
import type { RetryConfig as LiveRetryConfig } from '@/infrastructure/live-mirror/live-mirror-gateway';
import { LiveMirrorSynchronizationQueue } from '@/infrastructure/live-mirror/live-mirror-synchronization-queue';
import { MirroringLiveScheduleRepository } from '@/infrastructure/live-mirror/mirroring-live-schedule-repository';
import { createUnconfiguredMirrorGateway } from '@/infrastructure/live-mirror/unconfigured-live-mirror-gateway';
import {
  createMasterCatalogGateway,
  createSheetsValuesReader,
} from '@/infrastructure/master-catalog/google-sheets-master-catalog-gateway';
import type { RetryConfig as MasterRetryConfig } from '@/infrastructure/master-catalog/master-catalog-gateway';
import { isolateAppMetrics, type AppMetrics } from '@/infrastructure/metrics/app-metrics';
import { createBgmPlaybackModeReplicantStore } from '@/infrastructure/replicant/bgm-playback-mode-replicant-store';
import { createBgmTrackReasonReplicantStore } from '@/infrastructure/replicant/bgm-track-reason-replicant-store';
import { GameCatalogReplicantRepository } from '@/infrastructure/replicant/game-catalog-replicant-repository';
import { InfoBarSettingsReplicantRepository } from '@/infrastructure/replicant/info-bar-settings-replicant-repository';
import { LiveScheduleReplicantRepository } from '@/infrastructure/replicant/live-schedule-replicant-repository';
import { type ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';
import { RunReplicantRepository } from '@/infrastructure/replicant/run-replicant-repository';
import { createScheduleEndingReplicantStore } from '@/infrastructure/replicant/schedule-ending-replicant-store';
import { parseSpotifyPlaylistReference } from '@/infrastructure/spotify/spotify-playlist-reference';
import { createSpotifyTokenStore } from '@/infrastructure/spotify/spotify-token-store';
import {
  createSpotifyWebApiGateway,
  createUnconfiguredSpotifyWebApiGateway,
} from '@/infrastructure/spotify/spotify-web-api-gateway';

import packageInfo from '@/../package.json';

// NodeCG.ServerAPI のうち本ワイヤリングが触れる最小契約(構造的部分型・テスト容易性)。
// 実 NodeCG.ServerAPI<C> はこの契約を満たすため、本 wire は本物/モックの両方を受け入れる。
export type WireServerAPILike = {
  readonly Replicant: <Name extends ReplicantName>(
    name: Name,
    opts?: {
      readonly defaultValue?: ReplicantValues[Name];
      readonly schemaPath?: string;
      readonly persistent?: boolean;
    },
  ) => ReplicantValueStore<ReplicantValues[Name]>;
  // ハンドラは async(Promise<void>)も許容する。NodeCG.listenFor は fire-and-forget で
  // 戻り値を見ないため async でも構造的に問題ない(ack で結果を返す規約)。
  readonly listenFor: (
    messageName: string,
    handlerFunc: (data: unknown, ack?: AckLike) => void | Promise<void>,
  ) => void;
  readonly log: {
    readonly info: (message: string) => void;
    readonly warn: (message: string) => void;
  };
};


// テスト等で Sheets を経由しない場合のスタブ(常時 EXTERNAL 失敗)。
// 取込/書出は失敗しても Replicant の直近状態を維持して継続するため、未設定で起動しても
// 表示は壊れない。
const createUnconfiguredMasterGateway = (): MasterCatalogSource => ({
  fetchMaster: () =>
    Promise.resolve({
      success: false,
      error: {
        code: 'EXTERNAL',
        message:
          'master gateway 未設定(MASTER_SHEETS_SPREADSHEET_ID/credentials を確認)',
      },
    }),
});

// ── ハンドラ束(listenFor 用の name→callback の対応表) ─────────────────────

type HandlerEntry = {
  readonly name: string;
  // async ハンドラ(Promise<void>)も受け入れる。NodeCG.listenFor は戻り値を見ないため、
  // fire-and-forget の Promise<void> も void と等価に扱える。
  readonly handler: (data: unknown, ack?: AckLike) => void | Promise<void>;
};

// wire の戻り値(handler entries + 内部依存の一部公開・テスト/上位 bootstrap で使う)。
type WireResult = {
  readonly handlers: readonly HandlerEntry[];
  readonly recalculateScheduledStartTimeUseCase: Pick<RecalculateScheduledStartTimeUseCase, 'execute'>;
};

// 本番経路: 壁時計時刻供給(ISO 8601・UTC)。テストでは固定関数を注入する。
const realNow = (): string => new Date().toISOString();

// Sheets gateway の本番リトライポリシー(MasterCatalog / LiveMirror で対称・障害遮断)。
// maxAttempts=3 / baseDelayMs=300 は「一時的な接続断・レート制限から自己復旧」を狙う最小値で、
// 全失敗時のみ Result.error を返し直近 Replicant 状態を維持する責務は呼出側ハンドラ。
const MASTER_RETRY: Omit<MasterRetryConfig, 'errorReporter'> = { maxAttempts: 3, baseDelayMs: 300 };
const LIVE_MIRROR_RETRY: Omit<LiveRetryConfig, 'errorReporter'> = { maxAttempts: 3, baseDelayMs: 300 };

// ── ファクトリ本体 ────────────────────────────────────────

// 共通ロジック: NodeCG ServerAPI + 注入オプションから handlers を構築する。
// テストでは Mock NodeCG とスタブ gateway を渡し、本番では env から実 Sheets gateway を組む。
const buildWiring = (
  nodecg: WireServerAPILike,
  options: ErrorReportingDeps & {
    readonly metrics: AppMetrics;
    readonly masterGateway: MasterCatalogSource;
    readonly liveMirrorGateway: LiveSchedulePublisher;
    readonly now: () => string;
  },
): WireResult => {
  const metrics = isolateAppMetrics(options.metrics);
  const errorReporter = options.errorReporter;
  // exactOptionalPropertyTypes 下で defaultValue を持たせると ServerReplicantWithSchemaDefault と
  // 衝突するため、ここでは defaultValue を渡さず Replicant の schema default(各 schemas/*.json
  // の default)に任せる。
  const gameCatalogReplicant = nodecg.Replicant(gameCatalogRead.name);
  const liveScheduleReplicant = nodecg.Replicant(liveScheduleRead.name);
  const scheduleEndingReplicant = nodecg.Replicant(scheduleEndingRead.name);
  const activeRunReplicant = nodecg.Replicant(activeRunRead.name);
  const infoBarSettingsReplicant =
    nodecg.Replicant(infoBarSettingsRead.name);
  // layoutDisplay:set ハンドラの書込先。
  // UseCase を介さず handler から直接書き出すため Repository を持たず、Replicant 参照のみを wire する。
  const layoutDisplaySettingsReplicant =
    nodecg.Replicant(layoutDisplaySettingsRead.name);
  // master shortcut(▶ 全員 / ↺ 全員)等で ack 直前に即時射影するための書込窓口。
  // 周期 1s tick を持つ projector(extension/index.ts)とは別経路で、handler 側から
  // 「ack と同 tick で」 timerDisplay を更新するための同名 Replicant 参照を持つ
  // (NodeCG.Replicant は同名で同一インスタンスを返す idempotent 仕様)。
  const timerDisplayReplicant =
    nodecg.Replicant(timerDisplayRead.name);
  // qrCodes:set ハンドラの書込先(layoutDisplay と同方針・軽量 UI 設定)。
  const qrCodesReplicant = nodecg.Replicant(qrCodesRead.name);
  // performerAccount:set ハンドラの書込先(layoutDisplay / qrCodes と同方針・軽量 UI 設定)。
  const performerAccountDisplayReplicant =
    nodecg.Replicant(performerAccountDisplayRead.name);

  // ── Repository 実装(SSOT = Replicant) ────────────────────
  const gameCatalogRepository: GameCatalogRepository =
    new GameCatalogReplicantRepository(gameCatalogReplicant, errorReporter);
  const runRepository: RunRepository = new RunReplicantRepository(
    activeRunReplicant,
    errorReporter,
  );
  const infoBarSettingsRepository: InfoBarSettingsRepository =
    new InfoBarSettingsReplicantRepository(infoBarSettingsReplicant, errorReporter);

  // LiveSchedule 永続化窓口は decorator で wrap し、save 成功時に LiveSchedulePublisher へ
  // ベストエフォート連鎖発火する責務を加える (Layer 2)。
  // handler/UseCase 側はこの decorator を介して save するだけで mirror 発火が漏れず行き渡る。
  // mirror 失敗は ack の主結果に影響させず、NodeCG logger に警告として吐く。
  const baseLiveScheduleRepository = new LiveScheduleReplicantRepository(
    liveScheduleReplicant,
    errorReporter,
  );
  const mirrorSynchronizer = new LiveScheduleMirrorSynchronizer({
    gameCatalogRepository, runRepository, mirrorGateway: options.liveMirrorGateway,
  });
  const mirrorQueue = new LiveMirrorSynchronizationQueue({
    metrics,
    errorReporter,
    synchronize: (schedule): ReturnType<LiveScheduleMirrorSynchronizer['synchronize']> =>
      mirrorSynchronizer.synchronize(schedule),
    onMirrorFailure: (cause): void => {
      // リトライ後の message は回数しか伝えないため、名前付き範囲の不備など元の原因を
      // 運用者がログで判別できるよう cause に包まれた例外の message も併記する。
      const inner =
        cause.cause instanceof Error ? ` / ${cause.cause.message}` : '';
      nodecg.log.warn(
        `LiveMirror 書出しが失敗しました (best-effort): ${cause.code} ${cause.message}${inner}`,
      );
    },
  });

  const liveScheduleRepository: LiveScheduleRepository = new MirroringLiveScheduleRepository({
    inner: baseLiveScheduleRepository,
    requestSynchronization: (schedule): void => { mirrorQueue.request(schedule); },
  });

  // ── UseCase 群(domain 経由・SSOT 越し) ───────────────────
  const importMasterCatalogUseCase = new ImportMasterAndReconcileScheduleUseCase({
    gateway: options.masterGateway,
    scheduleEndingStore: createScheduleEndingReplicantStore(scheduleEndingReplicant),
    repository: gameCatalogRepository,
    liveScheduleRepository,
    runRepository,
  });
  const advanceProgressUseCase = new AdvanceProgressUseCase({
    liveScheduleRepository,
    runRepository,
    gameCatalogRepository,
  });
  const advanceFromClosingUseCase = new AdvanceFromClosingUseCase({
    liveScheduleRepository,
    runRepository,
    gameCatalogRepository,
  });
  const moveToGameUseCase = new MoveToGameUseCase({
    liveScheduleRepository,
    runRepository,
    gameCatalogRepository,
  });
  const updateInfoBarSettingsUseCase = new UpdateInfoBarSettingsUseCase({
    repository: infoBarSettingsRepository,
  });
  const startRunnerUseCase = new StartRunnerUseCase({ runRepository });
  const pauseRunnerUseCase = new PauseRunnerUseCase({ runRepository });
  const resumeRunnerUseCase = new ResumeRunnerUseCase({ runRepository });
  const finishRunnerUseCase = new FinishRunnerUseCase({
    runRepository,
    liveScheduleRepository,
  });
  const forfeitRunnerUseCase = new ForfeitRunnerUseCase({
    runRepository,
    liveScheduleRepository,
  });
  const editRunnerResultUseCase = new EditRunnerResultUseCase({
    runRepository,
    liveScheduleRepository,
  });
  const startAllRunnersUseCase = new StartOrResumeAllRunnersUseCase({ runRepository });
  const resetAllRunnersUseCase = new ResetAllRunnersUseCase({ runRepository, liveScheduleRepository });
  const insertBackupUseCase = new InsertBackupUseCase({
    runRepository,
    liveScheduleRepository,
    gameCatalogRepository,
  });
  const skipEntryUseCase = new SkipEntryUseCase({
    liveScheduleRepository,
    runRepository,
    gameCatalogRepository,
  });
  const returnBackupUseCase = new ReturnBackupUseCase({ liveScheduleRepository });
  const reorderEntriesUseCase = new ReorderEntriesUseCase({
    liveScheduleRepository,
  });
  const overrideScheduledTimeUseCase = new OverrideScheduledTimeUseCase({
    liveScheduleRepository,
  });
  const overridePrepTimeUseCase = new OverridePrepTimeUseCase({
    liveScheduleRepository,
  });
  const recalculateScheduledStartTimeUseCase = observeRecalculation(
    new RecalculateScheduledStartTimeUseCase({
      liveScheduleRepository,
      runRepository,
      gameCatalogRepository,
    }),
    metrics,
  );

  // ── Handler closures(name → handler) ─────────────────────
  // 編集系 mutation 後に走る共通後処理 (recalc + 結果組立) で要る依存と、
  // 操作直後の Run snapshot 解決で要る依存を一つに束ねた wire 内ローカル。
  // 各 factory の Deps 型は自分が使う subset のみ宣言しているため、spread で渡しても
  // 未使用フィールドは factory 側で型レベルに存在せず参照しようがない (集約境界の負保証)。
  const postTriggerDeps = {
    recalculateScheduledStartTimeUseCase,
    liveScheduleRepository,
    runRepository,
    now: options.now,
  } as const;

  const handlers: readonly HandlerEntry[] = [
    {
      name: masterImportMessage.name,
      handler: createMasterImportHandler({
        metrics,
        errorReporter,
        importMasterCatalogUseCase,
        recalculateScheduledStartTimeUseCase,
        now: options.now,
      }),
    },
    {
      name: infoBarSetMessage.name,
      handler: createInfoBarSetHandler({ errorReporter, updateInfoBarSettingsUseCase }),
    },
    {
      name: scheduleGoToMessage.name,
      handler: createScheduleGoToHandler({
        errorReporter,
        advanceProgressUseCase,
        moveToGameUseCase,
        previewScheduleGoToUseCase: new PreviewScheduleGoToUseCase(liveScheduleRepository),
        rewindScheduleUseCase: new RewindScheduleUseCase({
          liveScheduleRepository, runRepository, gameCatalogRepository,
        }),
        projectTimerDisplay: (now) => { triggerProjectTimerDisplay(activeRunReplicant, liveScheduleReplicant, runRepository, timerDisplayReplicant, now); },
        ...postTriggerDeps,
      }),
    },
    {
      name: scheduleAdvanceFromClosingMessage.name,
      handler: createScheduleAdvanceFromClosingHandler({
        errorReporter,
        advanceFromClosingUseCase,
        ...postTriggerDeps,
      }),
    },
    {
      name: scheduleInsertBackupMessage.name,
      handler: createScheduleInsertBackupHandler({
        errorReporter,
        insertBackupUseCase,
        ...postTriggerDeps,
      }),
    },
    {
      name: scheduleSkipMessage.name,
      handler: createScheduleSkipHandler({
        errorReporter,
        skipEntryUseCase,
        ...postTriggerDeps,
      }),
    },
    {
      name: scheduleReturnBackupMessage.name,
      handler: createScheduleReturnBackupHandler({
        errorReporter,
        returnBackupUseCase,
        ...postTriggerDeps,
      }),
    },
    {
      name: scheduleReorderMessage.name,
      handler: createScheduleReorderHandler({
        errorReporter,
        reorderEntriesUseCase,
        ...postTriggerDeps,
      }),
    },
    {
      name: scheduleOverridePlanMessage.name,
      handler: createScheduleOverridePlanHandler({
        errorReporter,
        overrideScheduledTimeUseCase,
        overridePrepTimeUseCase,
        ...postTriggerDeps,
      }),
    },
    {
      name: runnerStartMessage.name,
      handler: createRunnerStartHandler({
        errorReporter,
        startRunnerUseCase,
        ...postTriggerDeps,
      }),
    },
    {
      name: runnerPauseResumeMessage.name,
      handler: createRunnerPauseResumeHandler({
        errorReporter,
        pauseRunnerUseCase,
        resumeRunnerUseCase,
        ...postTriggerDeps,
      }),
    },
    {
      name: runnerFinishMessage.name,
      handler: createRunnerFinishHandler({
        errorReporter,
        finishRunnerUseCase,
        ...postTriggerDeps,
      }),
    },
    {
      name: runnerForfeitMessage.name,
      handler: createRunnerForfeitHandler({
        errorReporter,
        forfeitRunnerUseCase,
        ...postTriggerDeps,
      }),
    },
    {
      name: runnerEditMessage.name,
      handler: createRunnerEditHandler({
        errorReporter,
        editRunnerResultUseCase,
        ...postTriggerDeps,
      }),
    },
    {
      name: masterStartAllMessage.name,
      handler: createMasterStartAllHandler({
        errorReporter,
        startAllRunnersUseCase,
        recalculateScheduledStartTimeUseCase,
        runRepository,
        activeRunReplicant,
        liveScheduleReplicant,
        timerDisplayReplicant,
        now: options.now,
      }),
    },
    {
      name: masterResetAllMessage.name,
      handler: createMasterResetAllHandler({
        errorReporter,
        resetAllRunnersUseCase,
        recalculateScheduledStartTimeUseCase,
        runRepository,
        activeRunReplicant,
        liveScheduleReplicant,
        timerDisplayReplicant,
        now: options.now,
      }),
    },
    {
      // layoutDisplay:set。日付表示トグルの軽量設定書込(UseCase 不要)。
      name: layoutDisplaySetMessage.name,
      handler: createLayoutDisplaySetHandler({
        errorReporter,
        layoutDisplaySettingsReplicant,
      }),
    },
    {
      // qrCodes:set。waiting 右下 QR コード URL 2 件の軽量設定書込(UseCase 不要)。
      name: qrCodesSetMessage.name,
      handler: createQrCodesSetHandler({ errorReporter, qrCodesReplicant }),
    },
    {
      // performerAccount:set。出演者カードの配信先/X 交互表示周期の軽量設定書込(UseCase 不要)。
      name: performerAccountSetMessage.name,
      handler: createPerformerAccountSetHandler({
        errorReporter,
        performerAccountDisplayReplicant,
      }),
    },
  ];

  return { handlers, recalculateScheduledStartTimeUseCase };
};

// 本番 bootstrap: env から SheetsConfig を読み込み、適切に構築された gateway を渡して buildWiring する。
export const buildWiringFromEnv = (
  nodecg: WireServerAPILike,
  metrics: AppMetrics,
  errorReporter: ErrorReporter,
): WireResult => {
  // 解釈できない gid は未設定に倒れて既定タブを読むため、その事実を起動ログに残して誤設定に気づけるようにする。
  const config = readSheetsConfigFromEnv(process.env, (envName, raw) => {
    nodecg.log.warn(
      `${envName}="${raw}" は非負整数ではないため無視し、既定のタブを使います`,
    );
  });
  const masterGateway: MasterCatalogSource =
    config.masterSpreadsheetId === undefined
      ? createUnconfiguredMasterGateway()
      : createMasterCatalogGateway(
          createSheetsValuesReader({
            spreadsheetId: config.masterSpreadsheetId,
            ...(config.masterTabGid !== undefined
              ? { masterTabGid: config.masterTabGid }
              : {}),
            ...(config.performerTabGid !== undefined
              ? { performerTabGid: config.performerTabGid }
              : {}),
          }),
          { ...MASTER_RETRY, errorReporter },
        );

  const liveMirrorGateway: LiveSchedulePublisher =
    config.liveSpreadsheetId === undefined || config.liveTabGid === undefined
      ? createUnconfiguredMirrorGateway((message) => { nodecg.log.warn(message); })
      : createLiveMirrorGateway(
          createSheetsValuesWriter({
            spreadsheetId: config.liveSpreadsheetId,
            tabGid: config.liveTabGid,
            ...(config.liveAnchorRangeName !== undefined
              ? { anchorRangeName: config.liveAnchorRangeName }
              : {}),
          }),
          { ...LIVE_MIRROR_RETRY, errorReporter },
        );

  return buildWiring(nodecg, {
    metrics,
    errorReporter,
    masterGateway,
    liveMirrorGateway,
    now: realNow,
  });
};

// ack callback の response に渡される値 (handler は常に Result<T, AppError> を渡す前提だが、
// 非常時/外部呼出時に未知形状が来ても落ちないよう unknown→構造的型ガードで安全に取り出す)。
// `'k' in obj` (TS 4.9+) は obj を `unknown` のまま narrow するため as を介さず安全にアクセスできる。
type ResultLike = {
  readonly success: boolean;
  readonly error?: unknown;
};

const isResultLike = (value: unknown): value is ResultLike => {
  if (value === null || typeof value !== 'object') return false;
  if (!('success' in value)) return false;
  return typeof value.success === 'boolean';
};

// 未知形状の object から特定 key の string 値だけ安全に取り出す。
// `field in source` で narrow した後 `as` 不可ルールに沿う形で Object.entries 経由で参照する。
const extractStringField = (
  source: unknown,
  field: string,
): string | undefined => {
  if (source === null || typeof source !== 'object') return undefined;
  if (!(field in source)) return undefined;
  const entry = Object.entries(source).find(([key]) => key === field);
  if (entry === undefined) return undefined;
  const raw: unknown = entry[1];
  return typeof raw === 'string' ? raw : undefined;
};

// AppError.cause(原因例外)を 1 行の文字列に落とす。Error なら message、string ならそのまま。
// それ以外は undefined にして併記しない(String 化すると '[object Object]' が出てログを汚すだけのため)。
const describeCause = (error: unknown): string | undefined => {
  if (typeof error !== 'object' || error === null || !('cause' in error)) {
    return undefined;
  }
  // 'cause' in error の絞り込みで error は { cause: unknown } として扱える(型アサーション不要)。
  const { cause } = error;
  if (cause instanceof Error) return cause.message;
  if (typeof cause === 'string') return cause;
  return undefined;
};

// 操作履歴の出力先が分散しないよう、ack 結果は NodeCG logger に集約する。
const wrapAckForLogging = (
  messageName: string,
  ack: AckLike | undefined,
  logger: WireServerAPILike['log'],
  metrics: AppMetrics,
): AckLike => {
  return (errArg, response) => {
    if (isResultLike(response)) {
      if (response.success) {
        metrics.recordAck(messageName, 'ok', '');
        logger.info(`message ack ok: ${messageName}`);
      } else {
        metrics.recordAck(messageName, 'error', isAppError(response.error) ? response.error.code : 'INTERNAL');
        const code = extractStringField(response.error, 'code') ?? 'UNKNOWN';
        const message = extractStringField(response.error, 'message') ?? '';
        // 内部 message は利用者向け文言に丸められているため、原因例外の message を併記して運用時に原因を追えるようにする。
        const cause = describeCause(response.error);
        logger.warn(
          `message ack error: ${messageName} ${code} ${message}${cause === undefined ? '' : ` (cause: ${cause})`}`,
        );
      }
    }
    ack?.(errArg, response);
  };
};

// 全 handlers を NodeCG.listenFor に登録する(bootstrap から呼ぶ)。
// ack 結果は wrapAckForLogging 経由で NodeCG 標準 logger にも流す (操作履歴の単一出力先)。
export const registerHandlers = (
  nodecg: WireServerAPILike,
  wireResult: WireResult,
  metrics: AppMetrics,
): void => {
  const isolatedMetrics = isolateAppMetrics(metrics);
  wireResult.handlers.forEach((entry) => {
    nodecg.listenFor(entry.name, (data, ack) => {
      const loggingAck =
        wrapAckForLogging(entry.name, ack, nodecg.log, isolatedMetrics);
      return entry.handler(data, loggingAck);
    });
  });
};

// ── 待機画面 BGM サブシステム(完全オプトイン) ────────────────────────────
//
// BGM_PLAYLIST_URI が設定されたときだけ gateway/events-client/projector/relay を組み立てて起動する。
// 未設定時は BGM を起動せず、bgmStatus を schema default に戻す。

type BgmConfig = {
  // オプトインの鍵。未設定なら BGM サブシステム全体を不起動にする。
  readonly playlistUri?: string;
  readonly librespotApiUrl: string;
  readonly pcmPipePath: string;
  readonly pcmWsPort: number;
};

const BGM_DEFAULT_API_URL = 'http://go-librespot:3678';
const BGM_DEFAULT_PIPE_PATH = '/pipe/bgm.pcm';
const BGM_DEFAULT_WS_PORT = 9091;

// go-librespot REST の本番リトライポリシー(Sheets gateway と対称)。
const BGM_RETRY: Omit<BgmRetryConfig, 'errorReporter'> = { maxAttempts: 3, baseDelayMs: 300 };

// ポートは 1..65535 の整数のみ有効。NaN・非整数・範囲外は不正とみなす。
const isValidWsPort = (port: number): boolean =>
  Number.isInteger(port) && port >= 1 && port <= 65535;

const readBgmConfigFromEnv = (
  deps: { readonly warn?: (message: string) => void } = {},
): BgmConfig => {
  // process.env は index signature のため bracket 表記でアクセスする(TS4111)。
  const playlistUri = process.env['BGM_PLAYLIST_URI'];
  const apiUrl = process.env['BGM_LIBRESPOT_API_URL'];
  const pipePath = process.env['BGM_PCM_PIPE_PATH'];
  const rawPort = process.env['BGM_PCM_WS_PORT'];
  const parsedPort = rawPort === undefined ? BGM_DEFAULT_WS_PORT : Number(rawPort);

  // BGM_PCM_WS_PORT が指定されていて不正なら、黙って通さず BGM 全体を unconfigured 扱いにする
  // (throw で extension を止めない・誤設定を warn で可視化する)。playlistUri を落として不起動に倒す。
  if (rawPort !== undefined && !isValidWsPort(parsedPort)) {
    deps.warn?.(
      `BGM_PCM_WS_PORT が不正です(${rawPort})。BGM を無効化します(1..65535 の整数を指定してください)`,
    );
    return {
      librespotApiUrl: apiUrl ?? BGM_DEFAULT_API_URL,
      pcmPipePath: pipePath ?? BGM_DEFAULT_PIPE_PATH,
      pcmWsPort: BGM_DEFAULT_WS_PORT,
    };
  }

  return {
    ...(playlistUri !== undefined ? { playlistUri } : {}),
    librespotApiUrl: apiUrl ?? BGM_DEFAULT_API_URL,
    pcmPipePath: pipePath ?? BGM_DEFAULT_PIPE_PATH,
    pcmWsPort: parsedPort,
  };
};

// REST のベース URL(http://host:3678)を events の ws URL(ws://host:3678/events)へ変換する。
const toEventsWsUrl = (apiBaseUrl: string): string => {
  const base = apiBaseUrl.replace(/\/+$/u, '');
  const wsBase = base.startsWith('https://')
    ? `wss://${base.slice('https://'.length)}`
    : base.startsWith('http://')
      ? `ws://${base.slice('http://'.length)}`
      : base;
  return `${wsBase}/events`;
};

// unconfigured の起動時書き戻し: bgmStatus を schema default へ強制リセットする
// (Replicant は disk 永続のため、env を外した後の stale 値を残さない)。
const resetBgmStatus = (
  bgmStatusReplicant: ReplicantValueStore<BgmStatusDTO>,
): void => {
  // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant API は .value への代入で永続化する仕様(外部 SDK 境界)
  bgmStatusReplicant.value = { ...BGM_STATUS_DEFAULT };
};

// BGM サブシステムの dispose ハンドル(lifecycle component を DisposableStack へ積むための Disposable)。
type BgmSubsystem = Disposable;

const NOOP_DISPOSABLE: BgmSubsystem = { [Symbol.dispose]: (): void => undefined };

type BgmWiringDeps = ErrorReportingDeps & {
  readonly metrics: AppMetrics;
};

// env から BGM を組み立てて起動する。
// 契約:
//   - bgmStatus の書き戻しと bgm:* 全 handler の登録は必ず実施する(try の外)。一致 handler が無い Message は
//     NodeCG が ack を誰にも呼ばず dashboard の sendMessage が永久 pending になるため、未設定でも
//     unconfigured スタブ gateway を渡した handler を登録する(handler 側で VALIDATION を返す)。
//   - sidecar 連携部(events-client 接続・relay 生成/start)は try/catch で隔離する。誤設定(/pipe 不在等)で
//     extension 全機能(スケジュール・タイマー)を巻き込まないため、失敗時は warn で BGM のみ縮退する。
export const wireBgmFromEnv = (
  nodecg: WireServerAPILike,
  overrides: BgmWiringDeps,
): BgmSubsystem => {
  const errorReporter = overrides.errorReporter;
  const warn = (message: string): void => {
    nodecg.log.warn(message);
  };
  const metrics = isolateAppMetrics(overrides.metrics);
  const resolved = readBgmConfigFromEnv({ warn });
  const bgmStatusReplicant = nodecg.Replicant(bgmStatusRead.name);

  // gateway は設定有無で出し分ける(未設定は VALIDATION スタブ)。
  const gateway =
    resolved.playlistUri === undefined
      ? createUnconfiguredBgmPlayerGateway()
      : createGoLibrespotBgmPlayerGateway(
        { apiBaseUrl: resolved.librespotApiUrl }, { ...BGM_RETRY, errorReporter },
      );

  // bgm:* の全 handler を常時登録する(未設定でも登録・handler 側で VALIDATION を返す)。
  const playbackModesReplicant =
    nodecg.Replicant(bgmPlaybackModesRead.name);
  const handlerDeps =
    resolved.playlistUri === undefined
      ? { gateway, playbackModesReplicant, errorReporter, metrics }
      : { gateway, playbackModesReplicant, errorReporter, metrics, playlistUri: resolved.playlistUri };
  const playbackDeps = {
    gateway, playlistUri: resolved.playlistUri,
    playbackModes: createBgmPlaybackModeReplicantStore(playbackModesReplicant),
  };
  const registerBgm = (
    name: string,
    handler: (payload: unknown, ack: AckLike | undefined) => Promise<void>,
  ): void => {
    nodecg.listenFor(name, (payload, ack) =>
      handler(
        payload,
        wrapAckForLogging(name, ack, nodecg.log, metrics),
      ),
    );
  };
  registerBgm(bgmPlayMessage.name, createBgmPlayHandler({
    errorReporter, metrics, playBgmUseCase: new PlayBgmUseCase(playbackDeps),
  }));
  registerBgm(bgmStopMessage.name, createBgmStopHandler(handlerDeps));
  registerBgm(bgmNextMessage.name, createBgmNextHandler(handlerDeps));
  registerBgm(bgmPrevMessage.name, createBgmPrevHandler(handlerDeps));
  registerBgm(
    bgmPlayTrackMessage.name,
    createBgmPlayTrackHandler({
      errorReporter, metrics, playlistUri: resolved.playlistUri,
      playBgmTrackUseCase: new PlayBgmTrackUseCase(playbackDeps),
    }),
  );
  registerBgm(
    bgmSetVolumeMessage.name,
    createBgmSetVolumeHandler(handlerDeps),
  );
  registerBgm(
    bgmSetRepeatMessage.name,
    createBgmSetModeHandler({ errorReporter,
      updateBgmPlaybackModeUseCase: new UpdateBgmPlaybackModeUseCase(playbackDeps),
    }, 'repeat'),
  );
  registerBgm(
    bgmSetShuffleMessage.name,
    createBgmSetModeHandler({ errorReporter,
      updateBgmPlaybackModeUseCase: new UpdateBgmPlaybackModeUseCase(playbackDeps),
    }, 'shuffle'),
  );
  // 再生経路が使えないときの代替運用に必要なため、枠と理由の操作は
  // gateway/playlistUri に依存させない。
  const bgmBarFrameOnlyReplicant =
    nodecg.Replicant(bgmBarFrameOnlyRead.name);
  registerBgm(
    bgmSetBarFrameOnlyMessage.name,
    createBgmSetBarFrameOnlyHandler({ errorReporter, bgmBarFrameOnlyReplicant, logger: { warn } }),
  );
  const bgmTrackReasonsReplicant =
    nodecg.Replicant(bgmTrackReasonsRead.name);
  registerBgm(
    bgmSetTrackReasonMessage.name,
    createBgmSetTrackReasonHandler({ errorReporter, logger: { warn },
      setBgmTrackReasonUseCase: new SetBgmTrackReasonUseCase(
        createBgmTrackReasonReplicantStore(bgmTrackReasonsReplicant),
      ),
    }),
  );

  if (resolved.playlistUri === undefined) {
    // unconfigured: default へ強制リセットのみ(projector/relay は生成しない)。handler は上で登録済み。
    resetBgmStatus(bgmStatusReplicant);
    return NOOP_DISPOSABLE;
  }

  metrics.configureBgm({
    playlistUri: resolved.playlistUri,
    apiBaseUrl: resolved.librespotApiUrl,
    status: () => bgmStatusReplicant.value,
    modes: () => playbackModesReplicant.value,
  });

  // configured: projector を組み、起動時書き戻し(初期射影)は必ず実施する(try の外)。
  const projector = createBgmStatusProjector({
    metrics,
    errorReporter,
    bgmStatusReplicant,
    streamPort: resolved.pcmWsPort,
    logger: { warn },
  });
  projector.start();
  void projector.synchronize(() => gateway.fetchStatus());

  // sidecar 連携部は失敗を隔離する。events-client / relay の生成・起動で throw しても
  // BGM のみ縮退(connected:false のまま)し、上位(extension 本体)へは伝播させない。
  try {
    const eventsClient = createGoLibrespotEventsClient({
      errorReporter,
      wsUrl: toEventsWsUrl(resolved.librespotApiUrl),
      listener: {
        onEvent: (event) => {
          projector.handleEvent(event);
        },
        onConnectedChange: (connected) => {
          projector.setConnected(connected);
          if (connected) {
            void projector.synchronize(() => gateway.fetchStatus());
          }
        },
      },
      logger: { warn },
    });
    const relay = createPcmRelay({
      metrics,
      errorReporter,
      pipePath: resolved.pcmPipePath,
      port: resolved.pcmWsPort,
      logger: { warn },
    });

    // relay を先に起動して FIFO を開き待つ(writer 接続の前提=reader 在席)。
    relay.start();
    eventsClient.start();

    nodecg.log.info(
      `${packageInfo.name}: BGM subsystem started (stream port ${resolved.pcmWsPort}).`,
    );

    return {
      [Symbol.dispose]: (): void => {
        eventsClient.stop();
        relay.stop();
      },
    };
  } catch (cause) {
    reportSafely(errorReporter, cause, 'bgm-start');
    const message = cause instanceof Error ? cause.message : String(cause);
    warn(
      `BGM sidecar 連携の起動に失敗しました(BGM のみ縮退・他機能へは波及させません) ${message}`,
    );
    return NOOP_DISPOSABLE;
  }
};

// ── Spotify 連携サブシステム(完全オプトイン・再生系とは独立) ───────────────────
//
// SPOTIFY_CLIENT_ID が設定されたときだけ gateway/token store/projector/コールバックを組み立てる。
// 未設定なら spotifyLink を schema default へ強制リセットし、handler は VALIDATION を返す
// スタブ gateway で常時登録する(一致 handler が無い Message は ack が呼ばれず dashboard が
// 永久 pending になるため)。BGM 再生系(wireBgmFromEnv)とは状態も経路も共有しない。

type SpotifyConfig = {
  // オプトインの鍵。未設定なら Spotify 連携全体を不起動にする。
  readonly clientId?: string;
  readonly tokenStorePath: string;
  // 操作対象プレイリスト。再生系と同じ BGM_PLAYLIST_URI を源泉にする(対象は常に 1 本)。
  readonly playlistUri?: string;
};

// Replicant と同じ永続 volume 上に置く(再起動でトークンを失わないため)。
const SPOTIFY_DEFAULT_TOKEN_STORE_PATH = '/opt/nodecg/db/spotify-tokens.json';

const readSpotifyConfigFromEnv = (): SpotifyConfig => {
  // process.env は index signature のため bracket 表記でアクセスする(TS4111)。
  const clientId = process.env['SPOTIFY_CLIENT_ID'];
  const tokenStorePath = process.env['SPOTIFY_TOKEN_STORE_PATH'];
  const playlistUri = process.env['BGM_PLAYLIST_URI'];
  return {
    ...(clientId !== undefined && clientId !== '' ? { clientId } : {}),
    tokenStorePath:
      tokenStorePath === undefined || tokenStorePath === ''
        ? SPOTIFY_DEFAULT_TOKEN_STORE_PATH
        : tokenStorePath,
    ...(playlistUri !== undefined ? { playlistUri } : {}),
  };
};

// mount の注入口(NodeCG 本体 webserver への配線)。wire は Express 実装型に触れない。
type SpotifyMountLike = (
  path: string,
  handler: SpotifyCallbackHandler,
) => void;

// configured の起動時書き戻し: 永続トークンの有無から接続状態を復元する(再起動後の維持)。
// token store の load は throw しない契約だが、想定外例外で extension を巻き込まないよう囲む。
const restoreSpotifyLink = async (
  projector: SpotifyLinkProjector,
  gateway: SpotifyConnectionRestorationPort,
  warn: (message: string) => void,
  errorReporter: ErrorReporter,
): Promise<void> => {
  try {
    projector.restore(await gateway.restoreConnection());
  } catch (cause) {
    reportSafely(errorReporter, cause, 'spotify-restore');
    const message = cause instanceof Error ? cause.message : String(cause);
    warn(`Spotify 連携の起動時復元に失敗しました(未接続として継続します) ${message}`);
  }
};

// env から Spotify 連携を組み立てる。
// 契約:
//   - spotifyLink の書き戻しと 4 handler の登録は必ず実施する(try の外)。
//   - コールバック mount は configured 時のみ登録する。
//   - 連携部の生成/登録の失敗は try/catch で隔離し、warn + 縮退で extension を止めない
//     (BGM 再生系・スケジュール・タイマーへは一切波及させない)。
export const wireSpotifyFromEnv = (
  nodecg: WireServerAPILike,
  deps: ErrorReportingDeps & { readonly mount?: SpotifyMountLike; readonly metrics: AppMetrics },
): Disposable => {
  const metrics = isolateAppMetrics(deps.metrics);
  const errorReporter = deps.errorReporter;
  const warn = (message: string): void => {
    nodecg.log.warn(message);
  };
  const resolved = readSpotifyConfigFromEnv();
  const spotifyLinkReplicant = nodecg.Replicant(spotifyLinkRead.name);
  const projector = createSpotifyLinkProjector({
    errorReporter,
    spotifyLinkReplicant,
    logger: { warn },
  });

  const tokenStore = createSpotifyTokenStore(resolved.tokenStorePath, { errorReporter });
  const gateway =
    resolved.clientId === undefined
      ? createUnconfiguredSpotifyWebApiGateway()
      : createSpotifyWebApiGateway({
          errorReporter,
          clientId: resolved.clientId,
          tokenStore,
          notifier: {
            onPendingAuthorizationChange: projector.setPendingAuth,
            onAuthorized: projector.markAuthorized,
            onPermanentFailure: projector.markPermanentFailure,
          },
          logger: { warn },
        });

  const playlistId =
    resolved.playlistUri === undefined
      ? undefined
      : parseSpotifyPlaylistReference(resolved.playlistUri);

  // 4 handlers を常時登録する(未設定でも登録・handler 側で VALIDATION を返す)。
  const handlerDeps = {
    errorReporter,
    gateway,
    ...(resolved.clientId === undefined ? {} : { clientId: resolved.clientId }),
    ...(playlistId === undefined ? {} : { playlistId }),
  };
  [
    {
      name: spotifyBeginAuthMessage.name,
      handler: createSpotifyBeginAuthHandler({ errorReporter, clientId: resolved.clientId,
        beginSpotifyAuthorizationUseCase: new BeginSpotifyAuthorizationUseCase(gateway),
      }),
    },
    {
      name: spotifyFetchPlaylistMessage.name,
      handler: createSpotifyFetchPlaylistHandler(handlerDeps),
    },
    {
      name: spotifySearchTracksMessage.name,
      handler: createSpotifySearchTracksHandler(handlerDeps),
    },
    {
      name: spotifyCommitPlaylistMessage.name,
      handler: createSpotifyCommitPlaylistHandler(handlerDeps),
    },
  ].forEach((entry) => {
    nodecg.listenFor(entry.name, (data, ack) =>
      entry.handler(
        data,
        wrapAckForLogging(entry.name, ack, nodecg.log, metrics),
      ),
    );
  });

  if (resolved.clientId === undefined) {
    // unconfigured: default へ強制リセットのみ(env を外した後の stale 値を残さない)。
    projector.reset();
    return gateway;
  }

  void restoreSpotifyLink(projector, gateway, warn, errorReporter);

  // コールバック mount は configured 時のみ。登録失敗(mount 不在・重複登録等)は握って縮退する。
  try {
    deps.mount?.(
      SPOTIFY_CALLBACK_PATH,
      createSpotifyCallbackHandler({ errorReporter, logger: { warn },
        completeSpotifyAuthorizationUseCase: new CompleteSpotifyAuthorizationUseCase({
          session: gateway, markAuthorizationFailed: projector.markAuthorizationFailed, warn,
        }),
      }),
    );
    nodecg.log.info(
      `${packageInfo.name}: Spotify link wired (callback ${SPOTIFY_CALLBACK_PATH}).`,
    );
  } catch (cause) {
    reportSafely(errorReporter, cause, 'spotify-mount');
    const message = cause instanceof Error ? cause.message : String(cause);
    warn(
      `Spotify 認可コールバックの mount 登録に失敗しました(Spotify 連携のみ縮退・他機能へは波及させません) ${message}`,
    );
  }
  return gateway;
};
