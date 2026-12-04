import type NodeCG from '@nodecg/types';

import { graphicsAssetsRead } from '@/application/graphics-display-settings-read-contract';
import { gameCatalogRead, scheduleEndingRead } from '@/application/master-catalog-read-contract';
import type { ReplicantName, ReplicantValues } from '@/application/replicant-access-contract';
import type { ActiveRunDTO } from '@/application/run-observation-contract';
import { activeRunRead, currentGameIdRead, timerDisplayRead } from '@/application/run-observation-contract';
import { liveScheduleRead, runScheduleViewRead } from '@/application/schedule-read-contract';
import { sentryClientConfigRead } from '@/application/sentry-client-config-contract';
import { waitingScheduleViewRead } from '@/application/waiting-schedule-read-contract';
import { CRAWLER_OPTOUT_ROUTES } from '@/bundle/extension/crawler-optout';
import { createCurrentGameIdProjector } from '@/bundle/extension/current-game-id-projector';
import { DisposableStack } from '@/bundle/extension/disposable-stack';
import { readGraphicsAssetsFromEnv } from '@/bundle/extension/graphics-assets';
import { wireMetricsFromEnv } from '@/bundle/extension/metrics';
import { createRecalculateScheduler, DEFAULT_RECALCULATE_INTERVAL_MS } from '@/bundle/extension/recalculate-scheduler';
import { createRunScheduleViewProjector } from '@/bundle/extension/run-schedule-view-projector';
import { createTimerDisplayProjector } from '@/bundle/extension/timer-display-projector';
import { createWaitingScheduleViewProjector } from '@/bundle/extension/waiting-schedule-view-projector';
import type { WireServerAPILike } from '@/bundle/extension/wire';
import { buildWiringFromEnv, registerHandlers, wireBgmFromEnv, wireSpotifyFromEnv } from '@/bundle/extension/wire';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import { createSentryErrorReporter } from '@/infrastructure/error-reporting/sentry-error-reporter';
import type { ReplicantChangeSource } from '@/infrastructure/replicant/replicant-change-source';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';
import { RunReplicantRepository } from '@/infrastructure/replicant/run-replicant-repository';

import packageInfo from '@/../package.json';

// NodeCG extension のエントリポイント。dashboard → extension の 14 Message ハンドラを
// DI ワイヤリング(wire.ts)で組み立てて listenFor 登録する。Sheets gateway は環境変数から構成する。
//
// 起動と同時に timerDisplay 定期射影(毎秒・整数秒)を開始する。activeRun から
// elapsedAt(now) を再算出して timerDisplay Replicant に書き出し、graphics に経過秒表示を供給する。
// 射影は extension プロセス内に閉じる(集約は経過秒を保持しない設計と整合)。
//
// 起動と同時に開始予定時刻の再計算スケジューラ(10 秒周期)を開始する。走行中ゲームの
// 実開始アンカーと now の差分から後続ゲームの開始予定時刻を追従させる。
// 単発の更新トリガ(進行操作・実開始確定 等)は wire 経由の post-triggers が担うため、本 scheduler は
// 「リアルタイム継続更新」専用の周期駆動 wrapper として責務を分離する。
//
// タイマーや Replicant 購読を残さないよう、終了時にまとめて解放できるようにする。
// NodeCG は default export の戻り値を扱わないため、解放用の stack は runExtension から返す。
// eslint-disable-next-line functional/prefer-immutable-types -- SDK の mount は mutable な Express API 型を含むため
export const runExtension = (nodecg: Pick<NodeCG.ServerAPI, 'mount'> & {
  readonly log: Pick<NodeCG.ServerAPI['log'], 'info' | 'warn'>;
  readonly Replicant: <Name extends ReplicantName>(
    name: Name,
  ) => ReplicantValueStore<ReplicantValues[Name]> & ReplicantChangeSource<ReplicantValues[Name]>;
  readonly listenFor: NodeCG.ServerAPI['listenFor'] | WireServerAPILike['listenFor'];
}): DisposableStack => {
  const stack = new DisposableStack();
  const errorReporter = stack.use(createSentryErrorReporter({
    dsn: process.env['SENTRY_DSN'] ?? '',
    environment: process.env['SENTRY_ENVIRONMENT'] ?? '',
    release: process.env['APP_VERSION'] ?? '',
  }, (message) => { nodecg.log.warn(message); }));
  nodecg.log.info(`${packageInfo.name} extension loaded.`);

  // crawler / AI opt-out シグナル(robots.txt / .well-known/tdmrep.json / ai.txt)を
  // NodeCG webserver に mount する。mount は NodeCG 内部 middleware の後段に挿さるため既存
  // ページ配信には影響しない。配信は常時有効・無条件。mount 登録の失敗が extension 本体の
  // 起動を巻き込まないよう握り、warn に留める(既存の未設定でも安全に起動する初期化方針に整合)。
  try {
    CRAWLER_OPTOUT_ROUTES.forEach((route) => {
      nodecg.mount(route.path, route.handler);
    });
    nodecg.log.info(
      `${packageInfo.name}: crawler opt-out mounted (${CRAWLER_OPTOUT_ROUTES.length} routes).`,
    );
  } catch (cause) {
    reportSafely(errorReporter, cause, 'crawler-optout-mount');
    const message = cause instanceof Error ? cause.message : String(cause);
    nodecg.log.warn(
      `${packageInfo.name}: crawler opt-out の mount 登録に失敗しました: ${message}`,
    );
  }

  // SDK は handled ACK の callable 型を公開しないため、単一 handler 前提の listenFor だけを適合させる。
  // eslint-disable-next-line no-restricted-syntax -- SDK の ACK 型境界だけに限定する
  const wireApi: WireServerAPILike = nodecg as Omit<typeof nodecg, 'listenFor'> & Pick<WireServerAPILike, 'listenFor'>;

  const metrics = wireMetricsFromEnv(
    process.env['APP_VERSION'] ?? packageInfo.version,
    (message) => { nodecg.log.warn(message); },
    wireApi,
    errorReporter,
  );
  stack.use(metrics);
  const sentryClientConfig = wireApi.Replicant(
    sentryClientConfigRead.name, { persistent: false },
  );
  // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant の実行時設定を全置換する
  sentryClientConfig.value = {
    dsn: process.env['SENTRY_FRONTEND_DSN'] ?? '',
    environment: process.env['SENTRY_ENVIRONMENT'] ?? '',
    release: process.env['APP_VERSION'] ?? '',
  };

  const wireResult = buildWiringFromEnv(wireApi, metrics, errorReporter);
  registerHandlers(wireApi, wireResult, metrics);

  const graphicsAssetsReplicant = wireApi.Replicant(
    graphicsAssetsRead.name,
    { persistent: false },
  );
  // 外部 URL は毎回の起動時に全フィールドを置き換える。Replicant の過去値を残さないため、
  // 未設定・不正値も undefined として明示的に上書きする。
  // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant API の書込境界
  graphicsAssetsReplicant.value = readGraphicsAssetsFromEnv();

  nodecg.log.info(
    `${packageInfo.name}: ${wireResult.handlers.length} message handlers registered.`,
  );

  // timerDisplay 定期射影。NodeCG.Replicant() は同名で同一インスタンスを返す idempotent
  // 仕様のため、wire 側で宣言済みの activeRun / liveSchedule を再宣言して取得しても安全(同一共有)。
  // liveSchedule は後段の recalculateScheduler / currentGameIdProjector と共有する。
  const activeRunReplicant = wireApi.Replicant(activeRunRead.name);
  const timerDisplayReplicant =
    wireApi.Replicant(timerDisplayRead.name);
  const activeRunSource: ReplicantChangeSource<ActiveRunDTO> =
    nodecg.Replicant(activeRunRead.name);
  const liveScheduleSource: ReplicantChangeSource<LiveScheduleDTO> =
    nodecg.Replicant(liveScheduleRead.name);
  const projector = createTimerDisplayProjector({
    errorReporter,
    activeRunReplicant: activeRunSource,
    // closing(走者完走後の枠継続)中に DEFAULT_DISPLAY へ倒さないための active 判定源泉。
    liveScheduleReplicant: liveScheduleSource,
    runRepository: new RunReplicantRepository(activeRunReplicant, errorReporter),
    timerDisplayReplicant,
    // globalThis 経由で渡すことで、本番では Node の setInterval/clearInterval を、
    // テストでは Vitest の fake timers が差し替えた版を、それぞれ無改修で利用できる。
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    dateNow: () => new Date().toISOString(),
    logger: {
      warn: (message: string) => {
        nodecg.log.warn(message);
      },
    },
  });
  // 起動後に stack に登録する(start で setInterval ハンドルを掴んでから dispose 経路を確立)。
  // stop は idempotent のため、stack.dispose() → 後続の明示 stop でも no-op で安全。
  stack.use(projector);
  projector.start();

  nodecg.log.info(
    `${packageInfo.name}: timerDisplay projector started (1s tick).`,
  );

  const recalculateScheduler = createRecalculateScheduler({
    errorReporter,
    recalculateUseCase: wireResult.recalculateScheduledStartTimeUseCase,
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    dateNow: () => new Date().toISOString(),
    logger: {
      warn: (message: string) => {
        nodecg.log.warn(message);
      },
    },
  });
  stack.use(recalculateScheduler);
  recalculateScheduler.start(DEFAULT_RECALCULATE_INTERVAL_MS);

  nodecg.log.info(
    `${packageInfo.name}: recalculate scheduler started (${DEFAULT_RECALCULATE_INTERVAL_MS / 1000}s tick).`,
  );

  // currentGameId 射影。liveSchedule の status=current エントリの
  // gameId を別 Replicant currentGameId に射影し、表示の一括更新に供給する。
  // NodeCG.Replicant は同名で同一インスタンスを返す idempotent 仕様のため wire 側で宣言済みの
  // liveSchedule を再宣言しても安全(同一インスタンス共有・timer-display-projector と同方針)。
  const currentGameIdReplicant =
    wireApi.Replicant(currentGameIdRead.name);
  const currentGameIdProjector = createCurrentGameIdProjector({
    errorReporter,
    liveScheduleReplicant: liveScheduleSource,
    currentGameIdReplicant,
    logger: {
      warn: (message: string) => {
        nodecg.log.warn(message);
      },
    },
  });
  stack.use(currentGameIdProjector);
  currentGameIdProjector.start();

  nodecg.log.info(
    `${packageInfo.name}: currentGameId projector started (event-driven).`,
  );

  // runScheduleView 射影。single/race の配信画面が参照する進行凍結ビュー。
  // liveSchedule の active(current/closing)gameId が変わる進行時にのみ liveSchedule の snapshot を
  // runScheduleView へ発行し、編集・再計算(active 不変)では更新しない(次の Run へ進むまで変更前
  // スケジュール表示を維持する要件)。liveScheduleSource は currentGameId 射影と同じ購読源泉を共有する
  // (NodeCG.Replicant は同名で同一インスタンスを返す idempotent 仕様)。出力先 runScheduleView は
  // projector 内で永続値を seed 源泉にも使うため書込・読取両用の ReplicantValueStore として渡す。
  const runScheduleViewReplicant =
    wireApi.Replicant(runScheduleViewRead.name);
  const runScheduleViewProjector = createRunScheduleViewProjector({
    errorReporter,
    liveScheduleReplicant: liveScheduleSource,
    runScheduleViewReplicant,
    logger: {
      warn: (message: string) => {
        nodecg.log.warn(message);
      },
    },
  });
  stack.use(runScheduleViewProjector);
  runScheduleViewProjector.start();

  nodecg.log.info(
    `${packageInfo.name}: runScheduleView projector started (event-driven).`,
  );

  const waitingScheduleViewProjector = createWaitingScheduleViewProjector({
    errorReporter,
    gameCatalogReplicant: nodecg.Replicant(gameCatalogRead.name),
    scheduleEndingReplicant: nodecg.Replicant(scheduleEndingRead.name),
    liveScheduleReplicant: liveScheduleSource,
    activeRunReplicant: activeRunSource,
    waitingScheduleViewReplicant: wireApi.Replicant(waitingScheduleViewRead.name),
    logger: { warn: (message) => { nodecg.log.warn(message); } },
  });
  stack.use(waitingScheduleViewProjector);
  waitingScheduleViewProjector.start();

  // 待機画面 BGM サブシステム(完全オプトイン)。BGM_PLAYLIST_URI 設定時のみ gateway/events-client/
  // projector/relay を起動し、未設定なら bgmStatus を default へリセットする。
  // dispose(events-client/relay の stop)を stack へ積み、起動逆順の一括解放に載せる。
  const bgmSubsystem = wireBgmFromEnv(wireApi, { metrics, errorReporter });
  stack.use(bgmSubsystem);

  // Spotify 連携(プレイリスト編集系・完全オプトイン)。SPOTIFY_CLIENT_ID 設定時のみ
  // 認可コールバックを mount し、未設定なら spotifyLink を default へリセットする。
  // 再生系(BGM)とは独立に組み立て、連携の失敗を他機能へ波及させない。
  // mount は crawler opt-out と同じ NodeCG 本体 webserver への配線で、bundle パス配下ではなく
  // ルート直下(/spotify/callback)で受ける(Spotify に登録する redirect URI と完全一致させるため)。
  stack.use(wireSpotifyFromEnv(wireApi, {
    metrics,
    errorReporter,
    mount: (path, handler) => {
      nodecg.mount(path, handler);
    },
  }));

  // lifecycle component の stop を起動逆順で一括 dispose する DisposableStack を返す。
  // NodeCG bundle が将来 shutdown hook を提供したら本 stack を Symbol.dispose 経由で呼べば良い。
  return stack;
};

// NodeCG の bundle エントリ契約(`(nodecg) => void`)に整合させるためのラッパ。
// 戻り値の DisposableStack は NodeCG 側で扱われないため捨てるが、テストは runExtension を直接呼び
// stack の Symbol.dispose で 3 component の stop が起動逆順で呼ばれることを検証する。
const extension = (nodecg: NodeCG.ServerAPI): void => {
  runExtension(nodecg);
};

export default extension;
