import type { ReactElement } from 'react';

import type {
  GraphicsAssetsDTO,
  LayoutDisplaySettingsDTO,
  PerformerAccountDisplayDTO,
} from '@/application/graphics-display-settings-read-contract';
import type { ActiveRunDTO, TimerDisplayDTO } from '@/application/run-observation-contract';
import { DesignCard } from '@/bundle/graphics/components/design-card';
import { DesignClock } from '@/bundle/graphics/components/design-clock';
import { DesignDivider } from '@/bundle/graphics/components/design-divider';
import { DesignInfoBar } from '@/bundle/graphics/components/design-info-bar';
import { DesignStage } from '@/bundle/graphics/components/design-stage';
import { PerformerAccountText } from '@/bundle/graphics/components/performer-account-text';
import { DesignText } from '@/bundle/graphics/components/rect-fitted-text';
import { EventLogo, RoleIcon } from '@/bundle/graphics/components/replaceable-graphics-images';
import type { DeepReadonly } from '@/bundle/graphics/lib/deep-readonly';
import type { DesignRect } from '@/bundle/graphics/lib/design-coordinate-placement';
import { ENDING_LABEL } from '@/bundle/graphics/lib/ending-label';
import { fittedTextCapitalCenterY } from '@/bundle/graphics/lib/fitted-text-glyph-center';
import { formatCategoryPlatform } from '@/bundle/graphics/lib/game-category-caption';
import { selectPerformerAccountSlots } from '@/bundle/graphics/lib/performer-account';
import { performerCardAnimationStyle, performerCardKeyframesCss } from '@/bundle/graphics/lib/performer-card-entrance';
import { placePerformerWithinRegion } from '@/bundle/graphics/lib/performer-region-placement';
import { formatEstimate } from '@/bundle/graphics/lib/run-estimate-text';
import { resolveGame, selectCurrent, selectNextScheduled } from '@/bundle/graphics/lib/run-screen-game-selection';
import { formatElapsedHms } from '@/bundle/graphics/lib/run-timer-text';
import { resolveTimerColor } from '@/bundle/graphics/lib/timer-color';
import type { AspectRatio as DomainAspectRatio } from '@/domain/game/aspect-ratio';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import type { InfoBarSettingsDTO } from '@/domain/infobar/info-bar-settings';
import type { PerformerDTO } from '@/domain/performer/performer';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import type { RunnerStateDTO } from '@/domain/run/runner-state';

type RaceCaptureAspectRatio = Extract<DomainAspectRatio, '16:9' | '4:3'>;

type RaceScreenProps = {
  readonly liveSchedule: LiveScheduleDTO | undefined;
  readonly gameCatalog: GameCatalogDTO | undefined;
  readonly timerDisplay: TimerDisplayDTO | undefined;
  readonly infoBarSettings: InfoBarSettingsDTO | undefined;
  readonly layoutDisplaySettings: LayoutDisplaySettingsDTO | undefined;
  readonly performerAccountDisplay: PerformerAccountDisplayDTO | undefined;
  readonly activeRun: ActiveRunDTO | undefined;
  readonly now: Date;
  readonly aspectRatio: DomainAspectRatio;
  readonly graphicsAssets?: GraphicsAssetsDTO | undefined;
};

type CardKind = 'runner' | 'commentator';

type RaceGeometry = {
  readonly capture: DesignRect;
  readonly runnerRegion: DesignRect;
  readonly commentatorRegion: DesignRect;
  readonly runnerCardWidth: number;
  readonly commentatorCardWidth: number;
};

const rect = (
  x: number,
  y: number,
  width: number,
  height: number,
): DesignRect => ({ x, y, width, height });

const RACE_GEOMETRY = {
  '16:9': {
    capture: rect(12, 60, 944, 531),
    runnerRegion: rect(12, 60, 1896, 610),
    commentatorRegion: rect(12, 680, 1896, 69),
    runnerCardWidth: 944,
    commentatorCardWidth: 944,
  },
  '4:3': {
    capture: rect(44, 12, 912, 684),
    runnerRegion: rect(44, 12, 1832, 763),
    commentatorRegion: rect(44, 783, 1348, 69),
    runnerCardWidth: 912,
    commentatorCardWidth: 670,
  },
} as const satisfies Record<RaceCaptureAspectRatio, RaceGeometry>;

const GRID_GAP = 8;
const CAPTURE_CARD_GAP = 10;
const RACE_CARD_HEIGHT = 69;

const ICON_WIDTH = 71.82;
const ICON_HEIGHT_RUNNER = 49.258;
const ICON_HEIGHT_COMMENTATOR = 53.859;

// 名前の DesignText に渡す fontSize/lineHeight。アイコンの y もこの値から大文字中心を
// 算出するため、両者で共有できるようここへ切り出す。
const nameFontSize = (aspectRatio: RaceCaptureAspectRatio): number =>
  aspectRatio === '16:9' ? 46.6661 : 43.9995;

const nameLineHeight = (aspectRatio: RaceCaptureAspectRatio): number =>
  aspectRatio === '16:9' ? 66 : 62;

const gridColumns = (count: number): number => {
  if (count <= 2) return Math.max(count, 1);
  if (count === 3) return 3;
  return Math.ceil(Math.sqrt(count));
};

const runnerGridPosition = (
  geometry: RaceGeometry,
  index: number,
  count: number,
): { readonly x: number; readonly y: number; readonly scale: number } => {
  const columns = gridColumns(count);
  const canonicalHeight = geometry.capture.height + CAPTURE_CARD_GAP + RACE_CARD_HEIGHT;
  const position = placePerformerWithinRegion({
    region: geometry.runnerRegion,
    itemWidth: geometry.capture.width,
    itemHeight: canonicalHeight,
    gap: GRID_GAP,
    count,
    columns,
    index,
  });

  return {
    x: position.x,
    y: position.y,
    scale: position.scale,
  };
};

const commentatorPosition = (
  geometry: RaceGeometry,
  index: number,
  count: number,
): { readonly x: number; readonly y: number; readonly scale: number } => {
  const position = placePerformerWithinRegion({
    region: geometry.commentatorRegion,
    itemWidth: geometry.commentatorCardWidth,
    itemHeight: RACE_CARD_HEIGHT,
    gap: GRID_GAP,
    count,
    columns: count,
    index,
  });

  return {
    x: position.x,
    y: position.y,
    scale: position.scale,
  };
};

const runnerState = (
  activeRun: DeepReadonly<ActiveRunDTO> | undefined,
  performerId: string,
): DeepReadonly<RunnerStateDTO> | undefined =>
  activeRun?.run?.runnerStates.find((state) => state.performerId === performerId);

const runnerFinish = (state: DeepReadonly<RunnerStateDTO> | undefined): string =>
  state?.status === 'finished' && state.finishTimeSeconds !== undefined
    ? formatElapsedHms(state.finishTimeSeconds)
    : '';

// アイコンの x/幅/高さは役割ごとに固定し、y だけ名前の矩形に追従させる。
// 固定 y を使わない理由: finished/index によって名前の矩形 y が変わるため、追従させないと
// アイコンと名前の間に段差が生じる。
const iconRect = (
  aspectRatio: RaceCaptureAspectRatio,
  kind: CardKind,
  nameRectY: number,
): DesignRect => {
  const x = aspectRatio === '4:3' && kind === 'commentator' ? 9 : 20;
  const height = kind === 'runner' ? ICON_HEIGHT_RUNNER : ICON_HEIGHT_COMMENTATOR;
  const capCenterY =
    nameRectY +
    fittedTextCapitalCenterY({
      fontSize: nameFontSize(aspectRatio),
      lineHeight: nameLineHeight(aspectRatio),
    });
  return rect(x, capCenterY - height / 2, ICON_WIDTH, height);
};

const boundedTextRect = (
  center: number,
  left: number,
  right: number,
  y: number,
  height: number,
): DesignRect => {
  const halfWidth = Math.max(0, Math.min(center - left, right - center));
  return rect(center - halfWidth, y, halfWidth * 2, height);
};

const indexedValue = (
  first: number,
  second: number,
  index: number,
): number => (index === 1 ? second : first);

const nameRect = (
  aspectRatio: RaceCaptureAspectRatio,
  kind: CardKind,
  finished: boolean,
  index: number,
): DesignRect => {
  if (aspectRatio === '16:9') {
    return finished
      ? rect(96, 4.796, 250, 55.664)
      : boundedTextRect(
          indexedValue(329.974, 371.5855, index),
          92,
          618,
          kind === 'runner' ? 4.796 : indexedValue(5.766, 5, index),
          55.664,
        );
  }
  if (kind === 'runner') {
    return finished
      ? rect(96, 5, 180, 52.2)
      : boundedTextRect(
          indexedValue(304.9455, 308.2285, index),
          96,
          569,
          indexedValue(9, 5.796, index),
          52.2,
        );
  }
  return boundedTextRect(
    indexedValue(227.5405, 222.2925, index),
    90,
    416.93,
    6.667,
    52.2,
  );
};

const dividerRect = (aspectRatio: RaceCaptureAspectRatio, kind: CardKind): DesignRect => {
  if (aspectRatio === '16:9') return rect(618, 10, 4, 49);
  return kind === 'runner' ? rect(569, 10, 4, 49) : rect(416.93, 10, 4, 49);
};

const channelRect = (
  aspectRatio: RaceCaptureAspectRatio,
  kind: CardKind,
  index: number,
): DesignRect => {
  if (aspectRatio === '16:9') {
    return boundedTextRect(
      indexedValue(780.363, 772.362, index),
      622,
      944,
      kind === 'runner'
        ? indexedValue(13.829, 15.7, index)
        : indexedValue(15.7, 14.8, index),
      37.6,
    );
  }
  return kind === 'runner'
    ? boundedTextRect(
        indexedValue(740.363, 753.362, index),
        573,
        908,
        indexedValue(16.3, 15.7, index),
        37.6,
      )
    : boundedTextRect(
        indexedValue(552.714, 556.642, index),
        421,
        666,
        indexedValue(19.7, 18.4, index),
        31.667,
      );
};

const channelFontSize = (aspectRatio: RaceCaptureAspectRatio, kind: CardKind): number =>
  aspectRatio === '4:3' && kind === 'commentator' ? 26.6666 : 31.9998;

const RacePersonCard = ({
  performer,
  kind,
  aspectRatio,
  width,
  index,
  state,
  testPrefix,
  graphicsAssets,
  now,
  rotationIntervalSeconds,
}: {
  readonly performer: PerformerDTO;
  readonly kind: CardKind;
  readonly aspectRatio: RaceCaptureAspectRatio;
  readonly width: number;
  readonly index: number;
  readonly state?: RunnerStateDTO | undefined;
  readonly testPrefix: string;
  readonly graphicsAssets: GraphicsAssetsDTO | undefined;
  readonly now: Date;
  readonly rotationIntervalSeconds: number | undefined;
}): ReactElement => {
  const finish = kind === 'runner' ? runnerFinish(state) : '';
  const finished = finish !== '';
  const divider = dividerRect(aspectRatio, kind);
  const channel = channelRect(aspectRatio, kind, index);
  const name = nameRect(aspectRatio, kind, finished, index);
  const accounts = selectPerformerAccountSlots(
    performer,
    now,
    rotationIntervalSeconds,
  );

  return (
    <DesignCard
      rect={rect(0, 0, width, RACE_CARD_HEIGHT)}
      testId={testPrefix}
    >
      <RoleIcon
        rect={iconRect(aspectRatio, kind, name.y)}
        role={kind}
        graphicsAssets={graphicsAssets}
        testId={`${testPrefix}-role-icon`}
      />
      <DesignText
        rect={name}
        text={performer.displayName}
        preserveGlyphCenter="capital"
        fontSize={nameFontSize(aspectRatio)}
        lineHeight={nameLineHeight(aspectRatio)}
        minFontSize={12}
        testId={`${testPrefix}-name`}
      />
      {finished ? (
        <DesignText
          rect={
            aspectRatio === '16:9'
              ? rect(350, 12, 250, 40)
              : rect(282, 12, 270, 40)
          }
          text={finish}
          fontSize={26.6666}
          lineHeight={37}
          minFontSize={12}
          color={resolveTimerColor('finished')}
          testId={`${testPrefix}-finish`}
        />
      ) : (
        <div data-testid={`${testPrefix}-finish`} />
      )}
      <DesignDivider rect={divider} />
      <PerformerAccountText
        rect={channel}
        accounts={accounts}
        preserveGlyphCenter="lowercase"
        fontSize={channelFontSize(aspectRatio, kind)}
        lineHeight={channel.height}
        minFontSize={10}
        testId={`${testPrefix}-channel`}
      />
    </DesignCard>
  );
};

const RunnerPanels = ({
  runners,
  activeRun,
  aspectRatio,
  gameKey,
  graphicsAssets,
  now,
  rotationIntervalSeconds,
}: {
  readonly runners: readonly DeepReadonly<PerformerDTO>[];
  readonly activeRun: DeepReadonly<ActiveRunDTO> | undefined;
  readonly aspectRatio: RaceCaptureAspectRatio;
  readonly gameKey: string;
  readonly graphicsAssets: GraphicsAssetsDTO | undefined;
  readonly now: Date;
  readonly rotationIntervalSeconds: number | undefined;
}): ReactElement => {
  const geometry = RACE_GEOMETRY[aspectRatio];

  return (
    <section
      key={gameKey}
      data-testid="race-runners"
      style={{ position: 'absolute', left: 0, top: geometry.capture.y }}
    >
      {runners.map((runner, index) => {
        const position = runnerGridPosition(geometry, index, runners.length);
        const captureWidth = geometry.capture.width * position.scale;
        const captureHeight = geometry.capture.height * position.scale;
        const cardTop = captureHeight + CAPTURE_CARD_GAP * position.scale;
        const animation = performerCardAnimationStyle(index);

        return (
          <div
            key={runner.id}
            data-testid={`race-runner-${runner.id}-position`}
            data-grid-scale={position.scale}
            style={{
              position: 'absolute',
              left: position.x,
              top: position.y - geometry.capture.y,
              width: captureWidth,
              height: captureHeight + (CAPTURE_CARD_GAP + RACE_CARD_HEIGHT) * position.scale,
              ...animation,
            }}
          >
            <div
              style={{
                position: 'absolute',
                left: 0,
                top: cardTop,
                width: captureWidth,
                height: RACE_CARD_HEIGHT * position.scale,
              }}
            >
              <div
                style={{
                  width: geometry.runnerCardWidth,
                  height: RACE_CARD_HEIGHT,
                  transform: `scale(${position.scale})`,
                  transformOrigin: 'top left',
                }}
              >
                <RacePersonCard
                  performer={runner}
                  kind="runner"
                  aspectRatio={aspectRatio}
                  width={geometry.runnerCardWidth}
                  index={index}
                  state={runnerState(activeRun, runner.id)}
                  testPrefix={`race-runner-${runner.id}`}
                  graphicsAssets={graphicsAssets}
                  now={now}
                  rotationIntervalSeconds={rotationIntervalSeconds}
                />
              </div>
            </div>
          </div>
        );
      })}
    </section>
  );
};

const CommentatorPanels = ({
  commentators,
  aspectRatio,
  gameKey,
  graphicsAssets,
  now,
  rotationIntervalSeconds,
}: {
  readonly commentators: readonly DeepReadonly<PerformerDTO>[];
  readonly aspectRatio: RaceCaptureAspectRatio;
  readonly gameKey: string;
  readonly graphicsAssets: GraphicsAssetsDTO | undefined;
  readonly now: Date;
  readonly rotationIntervalSeconds: number | undefined;
}): ReactElement => {
  const geometry = RACE_GEOMETRY[aspectRatio];

  return (
    <section key={gameKey} data-testid="race-commentators">
      {commentators.map((commentator, index) => {
        const position = commentatorPosition(geometry, index, commentators.length);
        const animation = performerCardAnimationStyle(index);

        return (
          <div
            key={commentator.id}
            data-testid={`race-commentator-${commentator.id}-position`}
            data-grid-scale={position.scale}
            style={{
              position: 'absolute',
              left: position.x,
              top: position.y,
              width: geometry.commentatorCardWidth * position.scale,
              height: RACE_CARD_HEIGHT * position.scale,
              ...animation,
            }}
          >
            <div
              style={{
                width: geometry.commentatorCardWidth,
                height: RACE_CARD_HEIGHT,
                transform: `scale(${position.scale})`,
                transformOrigin: 'top left',
              }}
            >
              <RacePersonCard
                performer={commentator}
                kind="commentator"
                aspectRatio={aspectRatio}
                width={geometry.commentatorCardWidth}
                index={index}
                testPrefix={`race-commentator-${commentator.id}`}
                graphicsAssets={graphicsAssets}
                now={now}
                rotationIntervalSeconds={rotationIntervalSeconds}
              />
            </div>
          </div>
        );
      })}
    </section>
  );
};

const RaceTitleCard = ({
  aspectRatio,
  title,
  category,
  platform,
}: {
  readonly aspectRatio: RaceCaptureAspectRatio;
  readonly title: string;
  readonly category: string;
  readonly platform: string;
}): ReactElement =>
  aspectRatio === '16:9' ? (
    <DesignCard rect={rect(400, 759, 995.99, 251)}>
      <DesignText
        rect={rect(20, 33.466, 912.576, 87.328)}
        text={title}
        fontSize={73.3321}
        lineHeight={101}
        minFontSize={18}
      />
      <DesignDivider rect={rect(20, 151, 956, 4)} />
      <DesignText
        rect={rect(20, 176, 893.452, 52.2)}
        text={formatCategoryPlatform({ category, platform })}
        fontSize={43.9995}
        lineHeight={61}
        minFontSize={14}
        testId="race-category-platform"
      />
    </DesignCard>
  ) : (
    <DesignCard rect={rect(292, 860, 1100, 152)}>
      <DesignText
        rect={rect(20, 32.333, 698.9, 87.328)}
        text={title}
        fontSize={73.3321}
        lineHeight={101}
        minFontSize={18}
      />
      <DesignDivider rect={rect(813, 10, 4, 132)} />
      <div
        data-testid="race-category-platform"
        style={{
          position: 'absolute',
          left: 834.5,
          top: 21,
          width: 246,
          height: 102,
        }}
      >
        <DesignText
          rect={rect(0, 0, 246, 51)}
          text={category}
          fontSize={39.9996}
          lineHeight={51}
          minFontSize={12}
          testId="race-category"
        />
        <DesignText
          rect={rect(0, 51, 246, 51)}
          text={platform}
          fontSize={39.9996}
          lineHeight={51}
          minFontSize={12}
          testId="race-platform"
        />
      </div>
    </DesignCard>
  );

const RaceTimerCard = ({
  aspectRatio,
  elapsedSeconds,
  status,
  estimateSeconds,
}: {
  readonly aspectRatio: RaceCaptureAspectRatio;
  readonly elapsedSeconds: number | undefined;
  readonly status: TimerDisplayDTO['status'] | undefined;
  readonly estimateSeconds: number | undefined;
}): ReactElement => {
  const top = aspectRatio === '16:9' ? 789.8 : 783;

  return (
    <DesignCard rect={rect(1404, top, 505, 180)}>
      <DesignText
        rect={rect(110, 19.7, 285, 79.667)}
        text={formatElapsedHms(elapsedSeconds)}
        fontSize={66.6656}
        lineHeight={93}
        minFontSize={20}
        color={resolveTimerColor(status)}
        testId="race-timer"
      />
      <DesignDivider rect={rect(20, 108, 465, 4)} />
      <DesignText
        rect={rect(83.109, 124.8, 338.781, 39.333)}
        text={`予定タイム ${formatEstimate(estimateSeconds)}`}
        fontSize={33.3331}
        lineHeight={46}
        minFontSize={14}
        testId="race-estimate"
      />
    </DesignCard>
  );
};

export const RaceScreen = ({
  liveSchedule,
  gameCatalog,
  timerDisplay,
  infoBarSettings,
  layoutDisplaySettings,
  performerAccountDisplay,
  activeRun,
  now,
  aspectRatio: sourceAspectRatio,
  graphicsAssets,
}: DeepReadonly<RaceScreenProps>): ReactElement => {
  const aspectRatio: RaceCaptureAspectRatio =
    sourceAspectRatio === '4:3' || sourceAspectRatio === '16:9'
      ? sourceAspectRatio
      : '16:9';
  const current = selectCurrent(liveSchedule, gameCatalog);
  const next = selectNextScheduled(liveSchedule);
  const game = current?.game;
  const nextGame = next === undefined || next === ENDING_LABEL ? undefined : resolveGame(gameCatalog, next.gameId);
  const performers = game?.performers ?? [];
  const runners = performers.filter((performer) => performer.role === 'runner');
  const commentators = performers.filter(
    (performer) => performer.role === 'commentator',
  );
  const gameKey = current?.entry.gameId ?? 'no-current-game';
  const showDate = layoutDisplaySettings?.showDate ?? true;

  return (
    <DesignStage testId="race-screen">
      <style>{performerCardKeyframesCss()}</style>
      <div data-testid="race-bottom-area" data-aspect-ratio={aspectRatio}>
        {aspectRatio === '16:9' ? (
          <DesignClock
            rect={rect(12, 12.003, 445, 40)}
            now={now.getTime()}
            showDate={showDate}
            testId="race-clock"
          />
        ) : null}
        <RunnerPanels
          runners={runners}
          activeRun={activeRun}
          aspectRatio={aspectRatio}
          gameKey={gameKey}
          graphicsAssets={graphicsAssets}
          now={now}
          rotationIntervalSeconds={performerAccountDisplay?.rotationIntervalSeconds}
        />
        <CommentatorPanels
          commentators={commentators}
          aspectRatio={aspectRatio}
          gameKey={gameKey}
          graphicsAssets={graphicsAssets}
          now={now}
          rotationIntervalSeconds={performerAccountDisplay?.rotationIntervalSeconds}
        />
        <EventLogo
          rect={
            aspectRatio === '16:9'
              ? rect(12, 783.061, 380, 212.211)
              : rect(14.021, 860, 272.187, 152)
          }
          graphicsAssets={graphicsAssets}
          testId="race-event-logo"
        />
        <RaceTitleCard
          aspectRatio={aspectRatio}
          title={game?.title ?? ''}
          category={game?.category ?? ''}
          platform={game?.platform ?? ''}
        />
        <RaceTimerCard
          aspectRatio={aspectRatio}
          elapsedSeconds={timerDisplay?.elapsedSeconds}
          status={timerDisplay?.status}
          estimateSeconds={game?.estimateSeconds}
        />
        {aspectRatio === '4:3' ? (
          <DesignClock
            rect={rect(1434, 971, 445, 40)}
            now={now.getTime()}
            showDate={showDate}
            testId="race-clock"
          />
        ) : null}
        <DesignInfoBar
          infoBarSettings={infoBarSettings}
          now={now.getTime()}
          nextGameName={next === ENDING_LABEL ? ENDING_LABEL : nextGame?.title}
          testId="race-info-bar"
        />
      </div>
    </DesignStage>
  );
};
