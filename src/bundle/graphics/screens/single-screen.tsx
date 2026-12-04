import type { CSSProperties, ReactElement } from 'react';

import type {
  GraphicsAssetsDTO,
  LayoutDisplaySettingsDTO,
  PerformerAccountDisplayDTO,
} from '@/application/graphics-display-settings-read-contract';
import type { TimerDisplayDTO } from '@/application/run-observation-contract';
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
import type { RenderableAspectRatio as AspectRatio } from '@/bundle/graphics/lib/resolve-aspect-ratio';
import { formatEstimate } from '@/bundle/graphics/lib/run-estimate-text';
import { resolveGame, selectCurrent, selectNextScheduled } from '@/bundle/graphics/lib/run-screen-game-selection';
import { formatElapsedHms } from '@/bundle/graphics/lib/run-timer-text';
import { resolveTimerColor } from '@/bundle/graphics/lib/timer-color';
import { KuroScreen } from '@/bundle/graphics/screens/kuro-screen';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import type { InfoBarSettingsDTO } from '@/domain/infobar/info-bar-settings';
import type { PerformerDTO } from '@/domain/performer/performer';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';

export type SingleScreenProps = {
  readonly liveSchedule: LiveScheduleDTO | undefined;
  readonly gameCatalog: GameCatalogDTO | undefined;
  readonly timerDisplay: TimerDisplayDTO | undefined;
  readonly infoBarSettings: InfoBarSettingsDTO | undefined;
  readonly layoutDisplaySettings: LayoutDisplaySettingsDTO | undefined;
  readonly performerAccountDisplay: PerformerAccountDisplayDTO | undefined;
  readonly now: Date;
  readonly aspectRatio: AspectRatio;
  readonly graphicsAssets?: GraphicsAssetsDTO | undefined;
};

const rect = (
  x: number,
  y: number,
  width: number,
  height: number,
): DesignRect => ({ x, y, width, height });

const CARD_WIDTH = 445;
const CARD_HEIGHT = 170;
const CARD_GAP = 5;
const PERFORMER_REGION = rect(12, 302, CARD_WIDTH, 520);

const performerScale = (count: number): number =>
  count <= 3
    ? 1
    : Math.min(
        1,
        PERFORMER_REGION.height /
          (count * CARD_HEIGHT + (count - 1) * CARD_GAP),
      );

const performerPosition = (index: number, count: number): DesignRect => {
  const scale = performerScale(count);
  return rect(
    PERFORMER_REGION.x + (CARD_WIDTH - CARD_WIDTH * scale) / 2,
    PERFORMER_REGION.y + PERFORMER_REGION.height - (count * CARD_HEIGHT + (count - 1) * CARD_GAP) * scale + index * (CARD_HEIGHT + CARD_GAP) * scale,
    CARD_WIDTH * scale,
    CARD_HEIGHT * scale,
  );
};

const ROLE_ICON_X = 20;
const ROLE_ICON_WIDTH = 55.438;
const ROLE_ICON_HEIGHT_RUNNER = 34.016;
const ROLE_ICON_HEIGHT_COMMENTATOR = 41.578;
const ROLE_ICON_NAME_GAP = 12;

// 名前行。対称リザーブ(アイコン幅+間隔を左右で避けて中央寄せ)は配信欄の PerformerAccountText
// と同じ考え方だが、名前は常にアイコンありきの表示なので固定レイアウトとしてここで計算する。
const NAME_FONT_SIZE = 46.6661;
const NAME_LINE_HEIGHT = 65;
const NAME_MIN_FONT_SIZE = 16;
const NAME_ROW_HEIGHT = 55.667;
// カード幅 445 をそのまま対称リザーブの基準にしない理由: 配信欄(CHANNEL_X 49.042 起点、幅
// CHANNEL_WIDTH 343.274)の中心線は x=220.68 にあり、名前も x=20 起点でこの幅を使うことで
// 同じ中心線に揃う。
const NAME_FULL_WIDTH = 401.36;
const NAME_RESERVE = ROLE_ICON_WIDTH + ROLE_ICON_NAME_GAP;
const NAME_RECT_X = ROLE_ICON_X + NAME_RESERVE;
const NAME_RECT_WIDTH = NAME_FULL_WIDTH - NAME_RESERVE * 2;

const DIVIDER_X = 20;
const DIVIDER_WIDTH = 400;
const DIVIDER_HEIGHT = 4;
const ROW_GAP = 12;

const CHANNEL_X = 49.042;
const CHANNEL_WIDTH = 343.274;
const CHANNEL_HEIGHT = 39.333;
const CHANNEL_FONT_SIZE = 33.3331;
const CHANNEL_LINE_HEIGHT = 46;
const CHANNEL_MIN_FONT_SIZE = 12;

// 名前行・仕切り・配信欄の 3 要素を 1 ブロックとみなし、カードの高さに対して上下中央に置く。
// 出演者ごとに y をずらさない理由: 行間を固定した積み上げ位置をカード中央に寄せれば、
// アイコンと名前の段差が全出演者で同じ計算により消えるため。
const CARD_BLOCK_HEIGHT =
  NAME_ROW_HEIGHT + ROW_GAP + DIVIDER_HEIGHT + ROW_GAP + CHANNEL_HEIGHT;
const NAME_RECT_Y = (CARD_HEIGHT - CARD_BLOCK_HEIGHT) / 2;
const DIVIDER_Y = NAME_RECT_Y + NAME_ROW_HEIGHT + ROW_GAP;
const CHANNEL_Y = DIVIDER_Y + DIVIDER_HEIGHT + ROW_GAP;

const NAME_CAPITAL_CENTER_Y =
  NAME_RECT_Y +
  fittedTextCapitalCenterY({ fontSize: NAME_FONT_SIZE, lineHeight: NAME_LINE_HEIGHT });
const ROLE_ICON_Y_RUNNER = NAME_CAPITAL_CENTER_Y - ROLE_ICON_HEIGHT_RUNNER / 2;
const ROLE_ICON_Y_COMMENTATOR =
  NAME_CAPITAL_CENTER_Y - ROLE_ICON_HEIGHT_COMMENTATOR / 2;

const PerformerCard = ({
  performer,
  index,
  positionIndex,
  count,
  graphicsAssets,
  now,
  rotationIntervalSeconds,
}: {
  readonly performer: PerformerDTO;
  readonly index: number;
  readonly positionIndex: number;
  readonly count: number;
  readonly graphicsAssets: GraphicsAssetsDTO | undefined;
  readonly now: Date;
  readonly rotationIntervalSeconds: number | undefined;
}): ReactElement => {
  const accounts = selectPerformerAccountSlots(
    performer,
    now,
    rotationIntervalSeconds,
  );
  const position = performerPosition(positionIndex, count);
  const scale = performerScale(count);
  const cardStyle = {
    position: 'absolute',
    left: position.x,
    top: position.y,
    width: position.width,
    height: position.height,
    ...performerCardAnimationStyle(index),
  } as const satisfies CSSProperties;

  return (
    <div
      data-testid={`single-performer-${performer.id}-position`}
      data-grid-scale={scale}
      style={cardStyle}
    >
      <div
        style={{
          width: CARD_WIDTH,
          height: CARD_HEIGHT,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
        }}
      >
        <DesignCard
          rect={rect(0, 0, CARD_WIDTH, CARD_HEIGHT)}
          testId={`single-performer-${performer.id}`}
        >
          <RoleIcon
            rect={rect(
              performer.role === 'runner' ? 17.303 : 10,
              performer.role === 'runner' ? ROLE_ICON_Y_RUNNER : ROLE_ICON_Y_COMMENTATOR,
              performer.role === 'runner' ? 49.594 : 55.438,
              performer.role === 'runner'
                ? ROLE_ICON_HEIGHT_RUNNER
                : ROLE_ICON_HEIGHT_COMMENTATOR,
            )}
            role={performer.role}
            graphicsAssets={graphicsAssets}
            testId={`single-performer-${performer.id}-role-icon`}
          />
          <DesignText
            rect={rect(NAME_RECT_X, NAME_RECT_Y, NAME_RECT_WIDTH, NAME_ROW_HEIGHT)}
            text={performer.displayName}
            preserveGlyphCenter="capital"
            fontSize={NAME_FONT_SIZE}
            lineHeight={NAME_LINE_HEIGHT}
            minFontSize={NAME_MIN_FONT_SIZE}
            testId={`single-performer-${performer.id}-name`}
          />
          <DesignDivider
            rect={rect(DIVIDER_X, DIVIDER_Y, DIVIDER_WIDTH, DIVIDER_HEIGHT)}
            testId={`single-performer-${performer.id}-divider`}
          />
          <PerformerAccountText
            rect={rect(CHANNEL_X, CHANNEL_Y, CHANNEL_WIDTH, CHANNEL_HEIGHT)}
            accounts={accounts}
            preserveGlyphCenter="lowercase"
            fontSize={CHANNEL_FONT_SIZE}
            lineHeight={CHANNEL_LINE_HEIGHT}
            minFontSize={CHANNEL_MIN_FONT_SIZE}
            testId={`single-performer-${performer.id}-channel`}
          />
        </DesignCard>
      </div>
    </div>
  );
};

export const SingleScreen = ({
  liveSchedule,
  gameCatalog,
  timerDisplay,
  infoBarSettings,
  layoutDisplaySettings,
  performerAccountDisplay,
  now,
  aspectRatio,
  graphicsAssets,
}: DeepReadonly<SingleScreenProps>): ReactElement => {
  if (aspectRatio === '21:9') return <KuroScreen {...{ liveSchedule, gameCatalog, timerDisplay, infoBarSettings, layoutDisplaySettings, performerAccountDisplay, now, aspectRatio, graphicsAssets }} />;
  const current = selectCurrent(liveSchedule, gameCatalog);
  const next = selectNextScheduled(liveSchedule);
  const game = current?.game;
  const nextGame = next === undefined || next === ENDING_LABEL ? undefined : resolveGame(gameCatalog, next.gameId);
  const performers = game?.performers ?? [];
  const runnerCount = performers.filter((performer) => performer.role === 'runner').length;
  const commentatorCount = performers.filter((performer) => performer.role === 'commentator').length;
  const useFixedPerformerSlots =
    performers.length <= 3 && runnerCount <= 1 && commentatorCount <= 2;
  const gameKey = current?.entry.gameId ?? 'no-current-game';
  const showDate = layoutDisplaySettings?.showDate ?? true;

  return (
    <DesignStage testId="single-screen">
      <style>{performerCardKeyframesCss()}</style>
      <div data-aspect-ratio={aspectRatio}>
        <DesignClock
          rect={rect(12, 12.003, 445, 40)}
          now={now.getTime()}
          showDate={showDate}
          testId="single-clock"
        />
        <section key={gameKey} data-testid="single-performers">
          {performers.map((performer, index) => (
            <PerformerCard
              key={performer.id}
              performer={performer}
              index={index}
              positionIndex={
                useFixedPerformerSlots
                  ? performer.role === 'runner'
                    ? 0
                    : performers
                        .slice(0, index)
                        .filter((previous) => previous.role === 'commentator').length + 1
                  : index
              }
              count={useFixedPerformerSlots ? 3 : performers.length}
              graphicsAssets={graphicsAssets}
              now={now}
              rotationIntervalSeconds={performerAccountDisplay?.rotationIntervalSeconds}
            />
          ))}
        </section>
        <EventLogo
          rect={rect(12, 830, 329.974, 184.274)}
          graphicsAssets={graphicsAssets}
          testId="single-event-logo"
        />
        <DesignCard rect={rect(347, 830, 1045, 180)}>
          <DesignText
            rect={rect(20, 24.804, 1005, 61.6)}
            text={game?.title ?? ''}
            fontSize={51.9993}
            lineHeight={72}
            minFontSize={20}
            testId="single-game-title"
          />
          <DesignDivider rect={rect(20, 108, 1005, 4)} />
          <DesignText
            rect={rect(20, 123.333, 1011.974, 39.333)}
            text={formatCategoryPlatform(game)}
            fontSize={33.3331}
            lineHeight={46}
            minFontSize={16}
          />
        </DesignCard>
        <DesignCard rect={rect(1404, 830, 505, 180)}>
          <DesignText
            rect={rect(110, 17.333, 285, 79.667)}
            text={formatElapsedHms(timerDisplay?.elapsedSeconds)}
            fontSize={66.6656}
            lineHeight={93}
            minFontSize={20}
            color={resolveTimerColor(timerDisplay?.status)}
            testId="single-timer"
          />
          <DesignDivider rect={rect(20, 108, 465, 4)} />
          <DesignText
            rect={rect(83.109, 123.333, 338.781, 39.333)}
            text={`予定タイム ${formatEstimate(game?.estimateSeconds)}`}
            fontSize={33.3331}
            lineHeight={46}
            minFontSize={14}
            testId="single-estimate"
          />
        </DesignCard>
        <DesignInfoBar
          infoBarSettings={infoBarSettings}
          now={now.getTime()}
          nextGameName={next === ENDING_LABEL ? ENDING_LABEL : nextGame?.title}
          testId="single-info-bar"
        />
      </div>
    </DesignStage>
  );
};
