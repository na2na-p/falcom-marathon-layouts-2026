import type { ReactElement } from 'react';
import { useState } from 'react';

import { DesignDivider } from '@/bundle/graphics/components/design-divider';
import { DesignText } from '@/bundle/graphics/components/rect-fitted-text';
import { useBroadcastTextMeasurements } from '@/bundle/graphics/hooks/use-broadcast-text-measurements';
import { useRotatingNoticeTransition } from '@/bundle/graphics/hooks/use-rotating-notice-transition';
import { STAGE_WIDTH } from '@/bundle/graphics/lib/broadcast-stage-geometry';
import type { DeepReadonly } from '@/bundle/graphics/lib/deep-readonly';
import { designRectStyle } from '@/bundle/graphics/lib/design-coordinate-placement';
import { noticeScrollDurationSeconds, shouldScrollNotice } from '@/bundle/graphics/lib/notice-scroll-policy';
import { computeRotationIndex } from '@/bundle/graphics/lib/rotating-content-display';
import type { InfoBarSettingsDTO } from '@/domain/infobar/info-bar-settings';

const infoItems = (
  settings: InfoBarSettingsDTO | undefined,
  now: number,
): {
  readonly items: readonly string[];
  readonly visibleIndex: number | undefined;
} => {
  const items = settings?.items ?? [];
  if (settings?.displayMode !== 'rotation') return { items, visibleIndex: undefined };
  return {
    items,
    visibleIndex: computeRotationIndex(
      new Date(now),
      settings.rotationIntervalSeconds,
      items.length,
    ),
  };
};

const InfoBarItems = ({
  infoBarSettings,
  now,
  testId,
  containerWidth,
}: {
  readonly infoBarSettings: InfoBarSettingsDTO | undefined;
  readonly now: number;
  readonly testId: string;
  readonly containerWidth: number;
}): ReactElement => {
  const { items, visibleIndex } = infoItems(infoBarSettings, now);
  if (visibleIndex === undefined) {
    return <ParallelInfoItems items={items} containerWidth={containerWidth} testId={testId} />;
  }
  return (
    <>
      {items.map((item, index) => {
        const visible = visibleIndex === index;
        return (
          <RotatingInfoItem
            key={`${item}-${index}`}
            item={item}
            index={index}
            visible={visible}
            containerWidth={containerWidth}
            testId={testId}
          />
        );
      })}
    </>
  );
};

const INFO_BAR_KEYFRAMES =
  '@keyframes design-info-bar-marquee {' +
  'from { transform: translateX(0); }' +
  'to { transform: translateX(-50%); }' +
  '}';

const ParallelInfoItems = ({
  items,
  containerWidth,
  testId,
}: DeepReadonly<{
  readonly items: readonly string[];
  readonly containerWidth: number;
  readonly testId: string;
}>): ReactElement => {
  const [measurer, setMeasurer] = useState<HTMLDivElement | null>(null);
  const { contentWidth } = useBroadcastTextMeasurements({
    contentElement: measurer, containerElement: null, measurementKey: items, observeFonts: true,
  });
  const scrolling = shouldScrollNotice(contentWidth, containerWidth);
  const content = (copy: number): ReactElement => (
    <div aria-hidden={copy === 1} style={{ display: 'flex', gap: 24, paddingRight: 24 }}>
      {items.map((item, index) => (
        <span key={`${item}-${index}`} data-testid={copy === 0 ? `${testId}-item-${index}` : undefined}>
          {item}
        </span>
      ))}
    </div>
  );
  return (
    <>
      {scrolling ? (
        <div
          data-testid={`${testId}-marquee`}
          style={{
            display: 'flex',
            width: 'max-content',
            animation: `design-info-bar-marquee ${noticeScrollDurationSeconds(contentWidth)}s linear infinite`,
          }}
        >
          {content(0)}{content(1)}
        </div>
      ) : (
        <div data-testid={`${testId}-items`} style={{ display: 'flex', gap: 24 }}>
          {items.map((item, index) => (
            <span key={`${item}-${index}`} data-testid={`${testId}-item-${index}`}>{item}</span>
          ))}
        </div>
      )}
      <div
        ref={setMeasurer}
        aria-hidden
        style={{ position: 'absolute', visibility: 'hidden', display: 'flex', width: 'max-content', gap: 24 }}
      >
        {items.map((item, index) => <span key={`${item}-${index}`}>{item}</span>)}
      </div>
    </>
  );
};

const RotatingInfoItem = ({
  item,
  index,
  visible,
  containerWidth,
  testId,
}: DeepReadonly<{
  readonly item: string;
  readonly index: number;
  readonly visible: boolean;
  readonly containerWidth: number;
  readonly testId: string;
}>): ReactElement => {
  const [measurer, setMeasurer] = useState<HTMLSpanElement | null>(null);
  const { keepScrolling, style: transitionStyle } = useRotatingNoticeTransition(visible);
  const { contentWidth } = useBroadcastTextMeasurements({
    contentElement: measurer, containerElement: null, measurementKey: item, observeFonts: true,
  });
  const scrolling = shouldScrollNotice(contentWidth, containerWidth);
  return (
    <>
      <span
        data-testid={`${testId}-item-${index}`}
        aria-hidden={!visible}
        style={{ position: 'absolute', inset: 0, overflow: 'hidden', ...transitionStyle }}
      >
        {keepScrolling && scrolling ? (
          <span
            data-testid={`${testId}-item-${index}-marquee`}
            style={{
              display: 'flex',
              width: 'max-content',
              animation: `design-info-bar-marquee ${noticeScrollDurationSeconds(contentWidth)}s linear infinite`,
            }}
          >
            <span style={{ paddingRight: 96 }}>{item}</span>
            <span aria-hidden style={{ paddingRight: 96 }}>{item}</span>
          </span>
        ) : item}
      </span>
      <span
        ref={setMeasurer}
        aria-hidden
        style={{ position: 'absolute', visibility: 'hidden', whiteSpace: 'nowrap' }}
      >{item}</span>
    </>
  );
};

export const DesignInfoBar = ({
  infoBarSettings,
  now,
  nextGameName,
  testId = 'design-info-bar',
}: {
  readonly infoBarSettings: InfoBarSettingsDTO | undefined;
  readonly now: number;
  readonly nextGameName?: string | undefined;
  readonly testId?: string;
}): ReactElement => {
  const [notice, setNotice] = useState<HTMLDivElement | null>(null);
  const { containerWidth: noticeWidth } = useBroadcastTextMeasurements({
    contentElement: null, containerElement: notice, measurementKey: nextGameName, observeFonts: false,
  });
  return (
  <div
    data-testid={testId}
    style={{
      ...designRectStyle({ x: 0, y: 1020, width: STAGE_WIDTH, height: 60 }),
      background: '#b4b4b4',
      fontSize: 31.9998,
      fontWeight: 700,
      lineHeight: '44px',
    }}
  >
    <div
      ref={setNotice}
      data-testid={`${testId}-notice`}
      style={{
        position: 'absolute',
        left: nextGameName === undefined ? 12 : 772,
        top: 8,
        width: nextGameName === undefined ? 1896 : 1136,
        height: 44,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-start',
        gap: 24,
        overflow: 'hidden',
        whiteSpace: 'nowrap',
      }}
    >
      <InfoBarItems infoBarSettings={infoBarSettings} now={now} testId={testId} containerWidth={noticeWidth} />
    </div>
    {nextGameName === undefined ? null : (
      <>
        <DesignDivider
          rect={{ x: 758, y: 5, width: 4, height: 50 }}
          testId={`${testId}-next-divider`}
        />
        <DesignText
          rect={{ x: 21.505, y: 11.2, width: 714.992, height: 37.6 }}
          text={`Next: ${nextGameName}`}
          fontSize={31.9998}
          lineHeight={44}
          minFontSize={14}
          verticallyCentered
          testId={`${testId}-next`}
        />
      </>
    )}
    <style data-testid={`${testId}-keyframes`}>{INFO_BAR_KEYFRAMES}</style>
  </div>
  );
};
