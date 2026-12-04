import type { ReactElement } from 'react';

import { DesignCard } from '@/bundle/graphics/components/design-card';
import { DesignClock } from '@/bundle/graphics/components/design-clock';
import { DesignDivider } from '@/bundle/graphics/components/design-divider';
import { DesignInfoBar } from '@/bundle/graphics/components/design-info-bar';
import { DesignStage } from '@/bundle/graphics/components/design-stage';
import { PerformerAccountText } from '@/bundle/graphics/components/performer-account-text';
import { DesignText } from '@/bundle/graphics/components/rect-fitted-text';
import { EventLogo, RoleIcon } from '@/bundle/graphics/components/replaceable-graphics-images';
import { ENDING_LABEL } from '@/bundle/graphics/lib/ending-label';
import { selectPerformerAccountSlots } from '@/bundle/graphics/lib/performer-account';
import { formatEstimate } from '@/bundle/graphics/lib/run-estimate-text';
import { resolveGame, selectCurrent, selectNextScheduled } from '@/bundle/graphics/lib/run-screen-game-selection';
import { formatElapsedHms } from '@/bundle/graphics/lib/run-timer-text';
import { resolveTimerColor } from '@/bundle/graphics/lib/timer-color';
import type { SingleScreenProps } from '@/bundle/graphics/screens/single-screen';
import type { PerformerDTO } from '@/domain/performer/performer';

export const KuroScreen = (props: Readonly<SingleScreenProps>): ReactElement => {
  const { liveSchedule, gameCatalog, timerDisplay, infoBarSettings, layoutDisplaySettings, performerAccountDisplay, now, graphicsAssets } = props;
  const current = selectCurrent(liveSchedule, gameCatalog);
  const game = current?.game;
  const next = selectNextScheduled(liveSchedule);
  const nextGame = next === undefined || next === ENDING_LABEL ? undefined : resolveGame(gameCatalog, next.gameId);
  const performers = game?.performers ?? [];
  const roleCards = (role: PerformerDTO['role'], x: number): ReactElement => {
    const people = performers.filter((person) => person.role === role);
    const multiple = people.length > 1;
    const gap = multiple ? Math.min(4, 69 / (people.length * 2)) : 0;
    const height = (69 - gap * (people.length - 1)) / Math.max(1, people.length);
    const fontSize = Math.min(26, height * 26 / 32.5);
    const lineHeight = fontSize * 32 / 26;
    const inset = Math.min(2, height / 4);
    return <section>{people.map((person, index) => (
      <DesignCard key={person.id} rect={{ x, y: 783 + index * (height + gap), width: 670, height }} radius={multiple ? Math.min(15, height / 2) : 30} testId={`kuro-performer-${person.id}`}>
        <RoleIcon
          rect={multiple
            ? { x: 10, y: inset, width: 36, height: height - 2 * inset }
            : { x: role === 'runner' ? 28.089 : 9, y: role === 'runner' ? 10 : 7.567, width: 71.82, height: role === 'runner' ? 49.258 : 53.859 }}
          role={role}
          graphicsAssets={graphicsAssets}
        />
        <DesignText
          rect={multiple ? { x: 54, y: inset, width: 250, height: height - 2 * inset } : { x: 108, y: 13.967, width: 300, height: 41.067 }}
          text={person.displayName}
          preserveGlyphCenter="capital"
          fontSize={multiple ? fontSize : 34.6664}
          lineHeight={multiple ? lineHeight : 48}
          minFontSize={multiple ? Math.min(12, fontSize) : 14}
        />
        <DesignDivider rect={multiple ? { x: 312, y: inset, width: 4, height: height - 2 * inset } : { x: 416.93, y: 10, width: 4, height: 49 }} />
        <PerformerAccountText
          rect={multiple ? { x: 326, y: inset, width: 330, height: height - 2 * inset } : { x: 430, y: 13.967, width: 220, height: 41.067 }}
          accounts={selectPerformerAccountSlots(person, now, performerAccountDisplay?.rotationIntervalSeconds)}
          preserveGlyphCenter="lowercase"
          fontSize={multiple ? fontSize : 34.6664}
          lineHeight={multiple ? lineHeight : 48}
          minFontSize={multiple ? Math.min(12, fontSize) : 12}
        />
      </DesignCard>
    ))}</section>;
  };
  return <DesignStage testId="kuro-screen">
    {roleCards('runner', 44)}{roleCards('commentator', 722)}
    <EventLogo rect={{ x: 14.021, y: 860, width: 272.18, height: 152 }} graphicsAssets={graphicsAssets} testId="kuro-event-logo" />
    <DesignCard rect={{ x: 292, y: 860, width: 1100, height: 152 }}>
      <DesignText rect={{ x: 20, y: 32.333, width: 773, height: 87.334 }} text={game?.title ?? ''} fontSize={73.3321} lineHeight={102} minFontSize={20} testId="kuro-game-title" />
      <DesignDivider rect={{ x: 813, y: 10, width: 4, height: 132 }} />
      <DesignText rect={{ x: 827, y: 21.267, width: 253, height: 50.467 }} text={game?.category ?? ''} fontSize={42.6662} lineHeight={59} minFontSize={16} />
      <DesignText rect={{ x: 827, y: 80.267, width: 253, height: 50.467 }} text={game?.platform ?? ''} fontSize={42.6662} lineHeight={59} minFontSize={16} />
    </DesignCard>
    <DesignCard rect={{ x: 1404, y: 783, width: 505, height: 180 }}>
      <DesignText rect={{ x: 20, y: 17.333, width: 465, height: 79.667 }} text={formatElapsedHms(timerDisplay?.elapsedSeconds)} fontSize={66.6656} lineHeight={93} minFontSize={20} color={resolveTimerColor(timerDisplay?.status)} testId="kuro-timer" />
      <DesignDivider rect={{ x: 20, y: 108, width: 465, height: 4 }} />
      <DesignText rect={{ x: 20, y: 123.333, width: 465, height: 39.333 }} text={`予定タイム ${formatEstimate(game?.estimateSeconds)}`} fontSize={33.3331} lineHeight={46} minFontSize={14} />
    </DesignCard>
    <DesignClock rect={{ x: 1434, y: 971, width: 445, height: 40 }} now={now.getTime()} showDate={layoutDisplaySettings?.showDate ?? true} />
    <DesignInfoBar infoBarSettings={infoBarSettings} now={now.getTime()} nextGameName={next === ENDING_LABEL ? ENDING_LABEL : nextGame?.title} />
  </DesignStage>;
};
