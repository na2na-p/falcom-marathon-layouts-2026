import { Music2 } from 'lucide-react';
import qrcode from 'qrcode-generator';
import type { CSSProperties, ReactElement } from 'react';
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';

import type { BgmBarFrameOnlyDTO } from '@/application/bgm-overlay-frame-contract';
import type { BgmNowPlayingDTO, BgmStatusDTO } from '@/application/bgm-playback-read-contract';
import type { BgmTrackReasonsDTO } from '@/application/bgm-track-reason-read-contract';
import type {
  GraphicsAssetsDTO,
  LayoutDisplaySettingsDTO,
  QrCodesDTO,
} from '@/application/graphics-display-settings-read-contract';
import type { ScheduleEndingDTO } from '@/application/master-catalog-source';
import { qrCodeRotationPeriodMs } from '@/application/qr-code-rotation';
import { effectiveScheduledStartTime } from '@/application/read-scheduled-game-plan';
import type { WaitingScheduleViewDTO } from '@/application/waiting-schedule-read-contract';
import { DESIGN_CARD_DEFAULT_RADIUS_PX, DesignCard } from '@/bundle/graphics/components/design-card';
import { DesignClock } from '@/bundle/graphics/components/design-clock';
import { DesignDivider } from '@/bundle/graphics/components/design-divider';
import { DesignInfoBar } from '@/bundle/graphics/components/design-info-bar';
import { DesignStage } from '@/bundle/graphics/components/design-stage';
import { DesignText } from '@/bundle/graphics/components/rect-fitted-text';
import { EventLogo } from '@/bundle/graphics/components/replaceable-graphics-images';
import { useBroadcastTextMeasurements } from '@/bundle/graphics/hooks/use-broadcast-text-measurements';
import {
  bgmCaptionScrollDurationSeconds,
  shouldScrollBgmCaption,
} from '@/bundle/graphics/lib/bgm-caption-scroll-policy';
import { bgmReasonCutinReducer, initialBgmReasonCutinState } from '@/bundle/graphics/lib/bgm-reason-cutin';
import { selectBgmTrackReason } from '@/bundle/graphics/lib/bgm-track-reason';
import { STAGE_WIDTH } from '@/bundle/graphics/lib/broadcast-stage-geometry';
import { formatScheduledStartJst } from '@/bundle/graphics/lib/broadcast-wall-clock';
import type { DesignRect } from '@/bundle/graphics/lib/design-coordinate-placement';
import { DESIGN_PALETTE } from '@/bundle/graphics/lib/design-palette';
import { ENDING_LABEL } from '@/bundle/graphics/lib/ending-label';
import { crossfadeStyle, ROTATION_CROSSFADE } from '@/bundle/graphics/lib/rotating-content-display';
import { WaitingUpcomingSlots } from '@/bundle/graphics/lib/waiting-upcoming-slots';
import type { GameDTO } from '@/domain/game/game';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import type { InfoBarSettingsDTO } from '@/domain/infobar/info-bar-settings';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';

type WaitingProgramItem =
  | { readonly kind: 'game'; readonly entry: ProgressEntryDTO; readonly game: GameDTO | undefined }
  | { readonly kind: 'ending' };

type WaitingGameItem = Extract<WaitingProgramItem, { readonly kind: 'game' }>;

type QrSlot = {
  readonly id: 'left' | 'right';
  readonly label: string;
  readonly url: string;
};

type QrSlotPosition = {
  readonly label: DesignRect;
  readonly frame: DesignRect;
};

const HERO_RECT = {
  x: 12,
  y: 70,
  width: 1400,
  height: 290,
} as const satisfies DesignRect;

const QR_PANEL_RECT = {
  x: 874,
  y: 370,
  width: 1026,
  height: 450,
} as const satisfies DesignRect;

const BGM_BAR_RECT = {
  x: -30,
  y: 925,
  width: 1300,
  height: 70,
} as const satisfies DesignRect;

const BGM_REASON_CARD_RECT = {
  x: QR_PANEL_RECT.x,
  y: 830,
  width: BGM_BAR_RECT.width,
  height: BGM_BAR_RECT.height,
} as const satisfies DesignRect;

const BGM_REASON_CLIP_RECT = {
  x: BGM_REASON_CARD_RECT.x,
  y: BGM_REASON_CARD_RECT.y,
  width: STAGE_WIDTH - BGM_REASON_CARD_RECT.x,
  height: BGM_REASON_CARD_RECT.height,
} as const satisfies DesignRect;

const BGM_REASON_TEXT_STYLE = {
  fontSize: 33.3331,
  fontWeight: 700,
  whiteSpace: 'nowrap',
} as const satisfies CSSProperties;

const BGM_REASON_CUTIN_DURATION_SECONDS = ROTATION_CROSSFADE.durationSeconds;
const BGM_REASON_CUTIN_DURATION_MS = BGM_REASON_CUTIN_DURATION_SECONDS * 1000;
const BGM_REASON_MARQUEE_HOLD_SECONDS = 2;

const BGM_REASON_KEYFRAMES =
  '@keyframes waiting-bgm-reason-marquee {' +
  'from { transform: translateX(0); }' +
  'to { transform: translateX(-50%); }' +
  '}';

const BGM_ICON_RECT = {
  x: -30,
  y: 912,
  width: 128.07,
  height: 96,
} as const satisfies DesignRect;

// BGM バー(BGM_BAR_RECT)内のローカル座標で見た、アイコン右端の x。マーキー文字のクリップ領域は
// ここから始め、アイコンの透過部分に文字が被って見えるのを防ぐ。
const BGM_CONTENT_LEFT_PX =
  BGM_ICON_RECT.x + BGM_ICON_RECT.width - BGM_BAR_RECT.x;

const BGM_KEYFRAMES =
  '@keyframes waiting-bgm-marquee {' +
  'from { transform: translateX(0); }' +
  'to { transform: translateX(-50%); }' +
  '}';

const BGM_TEXT_STYLE = {
  fontSize: 33.3331,
  fontWeight: 700,
  whiteSpace: 'nowrap',
} as const satisfies CSSProperties;

const resolveGame = (
  catalog: GameCatalogDTO | undefined,
  gameId: string,
): GameDTO | undefined => catalog?.games.find((game) => game.id === gameId);

const runners = (game: GameDTO | undefined): string =>
  game?.performers
    .filter((performer) => performer.role === 'runner')
    .map((performer) => performer.displayName)
    .join(' / ') ?? '';

const category = (game: GameDTO | undefined): string => game?.category ?? '';

const metadata = (game: GameDTO | undefined): string => {
  const runnerNames = runners(game);
  const runnerLabel = runnerNames === '' ? '' : `Runner:${runnerNames}`;
  const gameCategory = category(game);
  if (gameCategory === '' || runnerLabel === '') {
    return `${gameCategory}${runnerLabel}`;
  }
  return `${gameCategory}\u3000${runnerLabel}`;
};

const selectUpcoming = (
  view: WaitingScheduleViewDTO | undefined,
  catalog: GameCatalogDTO | undefined,
): {
  readonly next: WaitingGameItem | undefined;
  readonly subsequent: readonly WaitingProgramItem[];
} => {
  const upcoming = (view?.upcomingEntries ?? [])
    .map((entry): WaitingGameItem => ({ kind: 'game', entry, game: resolveGame(catalog, entry.gameId) }));
  const next = upcoming[0];
  if (next === undefined) return { next: undefined, subsequent: [] };
  const subsequent = upcoming.slice(1, WaitingUpcomingSlots.length + 1);
  const ending: WaitingProgramItem = { kind: 'ending' };
  return { next, subsequent: subsequent.length < WaitingUpcomingSlots.length ? [...subsequent, ending] : subsequent };
};

const qrSlots = (qrCodes: QrCodesDTO | undefined): readonly QrSlot[] => {
  const slots: readonly QrSlot[] = [
    { id: 'left', label: 'イベント告知用Xはこちら', url: qrCodes?.left ?? '' },
    { id: 'right', label: 'イベントスケジュールはこちら', url: qrCodes?.right ?? '' },
  ];
  return slots.filter((slot) => slot.url !== '');
};

// 設定済みの QR を全件返し、そのうち表示中の 1 件を visibleId で示す。
const selectQrSlots = (
  qrCodes: QrCodesDTO | undefined,
  now: number,
): {
  readonly slots: readonly QrSlot[];
  readonly visibleId: QrSlot['id'] | undefined;
} => {
  const slots = qrSlots(qrCodes);
  const visible =
    slots.length <= 1 ? slots[0] : slots[(Math.floor(now / qrCodeRotationPeriodMs) + 1) % slots.length];
  return { slots, visibleId: visible?.id };
};

const qrSlotPosition = (): QrSlotPosition => {
  return {
    label: { x: 30, y: 21.667, width: 966, height: 63.333 },
    frame: { x: 354.908, y: 110, width: 316.18, height: 316.18 },
  };
};

const qrMatrix = (url: string): readonly (readonly boolean[])[] | null => {
  if (url === '') return null;
  try {
    const code = qrcode(0, 'L');
    code.addData(url);
    code.make();
    const count = code.getModuleCount();
    return Array.from({ length: count }, (_, row) =>
      Array.from({ length: count }, (_, column) => code.isDark(row, column)),
    );
  } catch {
    return null;
  }
};

type WaitingScreenProps = {
  readonly waitingScheduleView: WaitingScheduleViewDTO | undefined;
  readonly scheduleEnding: ScheduleEndingDTO | null | undefined;
  readonly gameCatalog: GameCatalogDTO | undefined;
  readonly layoutDisplaySettings: LayoutDisplaySettingsDTO | undefined;
  readonly infoBarSettings?: InfoBarSettingsDTO | undefined;
  readonly qrCodes: QrCodesDTO | undefined;
  readonly bgmStatus: BgmStatusDTO | undefined;
  readonly bgmBarFrameOnly: BgmBarFrameOnlyDTO | undefined;
  readonly bgmTrackReasons: BgmTrackReasonsDTO | undefined;
  readonly graphicsAssets?: GraphicsAssetsDTO | undefined;
  readonly now: Date;
};

export const WaitingScreen = ({
  waitingScheduleView,
  scheduleEnding,
  gameCatalog,
  layoutDisplaySettings,
  infoBarSettings,
  qrCodes,
  bgmStatus,
  bgmBarFrameOnly,
  bgmTrackReasons,
  graphicsAssets,
  now,
}: WaitingScreenProps): ReactElement => {
  const { next, subsequent } = selectUpcoming(waitingScheduleView, gameCatalog);
  const endingTime = formatScheduledStartJst(waitingScheduleView?.endingStartTime ?? undefined, false);
  const sheetEndingTitle = scheduleEnding?.title.trim() ?? '';
  const endingTitle = sheetEndingTitle === '' ? ENDING_LABEL : sheetEndingTitle;
  return (
    <DesignStage>
      <DesignText
        rect={{ x: 42.003, y: 10, width: 400, height: 53.102 }}
        text="次のゲーム"
        fontSize={44.4578}
        align="left"
      />
      <DesignClock
        rect={{ x: 1455, y: 20, width: 445, height: 40 }}
        now={now.getTime()}
        showDate={layoutDisplaySettings?.showDate ?? true}
      />
      {next === undefined ? <EmptyNotice title={endingTitle} time={endingTime} /> : <NextGame resolved={next} />}
      <Upcoming items={subsequent} endingTitle={endingTitle} endingTime={endingTime} />
      <QrPanel qrCodes={qrCodes} now={now.getTime()} />
      <EventLogo
        rect={{ x: 1424.996, y: 80.112, width: 483.078, height: 269.773 }}
        graphicsAssets={graphicsAssets}
        testId="waiting-event-logo"
      />
      <BgmBar bgmStatus={bgmStatus} frameOnly={bgmBarFrameOnly} graphicsAssets={graphicsAssets} />
      <BgmTrackReasonCard
        reason={selectBgmTrackReason(bgmStatus, bgmBarFrameOnly, bgmTrackReasons)}
      />
      <DesignInfoBar infoBarSettings={infoBarSettings} now={now.getTime()} />
    </DesignStage>
  );
};

const EmptyNotice = ({ title, time }: {
  readonly title: string;
  readonly time: string;
}): ReactElement => (
  <DesignCard rect={HERO_RECT}>
    <DesignText
      rect={time === ''
        ? { x: 0, y: 0, width: HERO_RECT.width, height: HERO_RECT.height }
        : { x: 21.018, y: 0, width: 1357.961, height: 173.298 }}
      text={title}
      fontSize={66.6656}
      align="center"
      verticallyCentered
      testId="empty-notice-text"
    />
    {time === '' ? null : (
      <>
        <DesignDivider
          rect={{ x: 20, y: 173.298, width: 1360, height: 4 }}
          testId="empty-notice-divider"
        />
        <DesignText
          rect={{ x: 31, y: 197.2, width: 1338, height: 66.8 }}
          text={`${time} ~`}
          fontSize={55.9992}
          lineHeight={78}
          minFontSize={18}
          align="center"
          testId="empty-notice-time"
        />
      </>
    )}
  </DesignCard>
);

const NextGame = ({
  resolved,
}: {
  readonly resolved: WaitingGameItem;
}): ReactElement => (
  <section data-testid="next-game">
    <DesignCard rect={HERO_RECT}>
      <DesignText
        rect={{ x: 21.018, y: 45.637, width: 1357.961, height: 83.133 }}
        text={resolved.game?.title ?? ''}
        fontSize={69.3322}
        lineHeight={97}
        minFontSize={24}
        maxLines={2}
        align="center"
        testId="next-game-title"
      />
      <DesignDivider
        rect={{ x: 20, y: 173.298, width: 1360, height: 4 }}
        testId="next-game-divider"
      />
      <DesignText
        rect={{ x: 31, y: 197.2, width: 1338, height: 66.8 }}
        text={metadata(resolved.game)}
        fontSize={55.9992}
        lineHeight={78}
        minFontSize={18}
        align="center"
        testId="next-game-category"
      />
    </DesignCard>
  </section>
);

const Upcoming = ({
  items,
  endingTitle,
  endingTime,
}: {
  readonly items: readonly WaitingProgramItem[];
  readonly endingTitle: string;
  readonly endingTime: string;
}): ReactElement => (
  <section data-testid="upcoming-list">
    {items.map((item, index) => {
      const slot = WaitingUpcomingSlots[index];
      return slot === undefined ? null : (
        <UpcomingItem
          key={item.kind === 'ending' ? 'ending' : item.entry.gameId}
          resolved={item}
          endingTitle={endingTitle}
          endingTime={endingTime}
          rect={slot.frame}
          contentRects={slot.content}
        />
      );
    })}
  </section>
);

const UpcomingItem = ({
  resolved,
  endingTitle,
  endingTime,
  rect,
  contentRects,
}: {
  readonly resolved: WaitingProgramItem;
  readonly endingTitle: string;
  readonly endingTime: string;
  readonly rect: DesignRect;
  readonly contentRects: {
    readonly title: DesignRect;
    readonly category: DesignRect;
  };
}): ReactElement => {
  const itemId = resolved.kind === 'ending' ? 'ending' : resolved.entry.gameId;
  const scheduledStart = resolved.kind === 'ending'
    ? endingTime
    : formatScheduledStartJst(effectiveScheduledStartTime(resolved.entry), false);
  return (
    <DesignCard rect={rect} testId={`upcoming-item-${itemId}`}>
      <DesignText
        rect={{ x: 30.003, y: -47, width: 140.961, height: 47 }}
        text={scheduledStart === '' ? '' : `${scheduledStart} ~`}
        fontSize={39.9997}
        lineHeight={55}
        minFontSize={14}
        align="left"
        testId={`upcoming-time-${itemId}`}
      />
      <DesignText
        rect={contentRects.title}
        text={resolved.kind === 'ending' ? endingTitle : resolved.game?.title ?? ''}
        fontSize={35.9997}
        lineHeight={50}
        minFontSize={16}
        align="center"
        testId={`upcoming-title-${itemId}`}
      />
      <DesignDivider
        rect={{ x: 20, y: 68, width: 810, height: 4 }}
        testId={`upcoming-divider-${itemId}`}
      />
      <DesignText
        rect={contentRects.category}
        text={resolved.kind === 'ending' ? '' : metadata(resolved.game)}
        fontSize={26.6666}
        lineHeight={37}
        minFontSize={14}
        align="center"
        testId={`upcoming-category-${itemId}`}
      />
    </DesignCard>
  );
};

const QrPanel = ({
  qrCodes,
  now,
}: {
  readonly qrCodes: QrCodesDTO | undefined;
  readonly now: number;
}): ReactElement | null => {
  const { slots, visibleId } = selectQrSlots(qrCodes, now);
  if (slots.length === 0) return null;
  return (
    <DesignCard rect={QR_PANEL_RECT} testId="waiting-qr-panel">
      {slots.map((slot) => (
        <QrSlot
          key={slot.id}
          slot={slot}
          position={qrSlotPosition()}
          visible={slot.id === visibleId}
        />
      ))}
    </DesignCard>
  );
};

const QrSlot = ({
  slot,
  position,
  visible,
}: {
  readonly slot: QrSlot;
  readonly position: QrSlotPosition;
  readonly visible: boolean;
}): ReactElement => (
  <div
    data-testid={`waiting-qr-${slot.id}`}
    aria-hidden={!visible}
    style={{ position: 'absolute', inset: 0, ...crossfadeStyle(visible) }}
  >
    <DesignText
      rect={position.label}
      text={slot.label}
      fontSize={53.3326}
      lineHeight={74}
      minFontSize={16}
      align="center"
      testId={`waiting-qr-label-${slot.id}`}
    />
    <QrFrame rect={position.frame} slotId={slot.id} url={slot.url} />
  </div>
);

// 角丸は背景にだけ掛かり、子の SVG はクリップしない。高密度の QR では読取り余白が角の切り込みより狭くなりうるため、
// overflow で切り取るとコード部分が欠ける。
const QR_FRAME_RADIUS_PX = 24;

const QrFrame = ({
  rect,
  slotId,
  url,
}: {
  readonly rect: DesignRect;
  readonly slotId: QrSlot['id'];
  readonly url: string;
}): ReactElement => {
  // 待機画面は毎秒再描画されるため、描画のたびに QR を符号化し直すと CPU を無駄に使う。URL が変わるときだけ計算する。
  const matrix = useMemo(() => qrMatrix(url), [url]);
  const size = matrix === null ? 0 : rect.width * matrix.length / (matrix.length + 8);
  return (
    <div
      data-testid={`waiting-qr-frame-${slotId}`}
      data-qr-rendered={matrix === null ? 'false' : 'true'}
      style={{
        position: 'absolute',
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#fff',
        borderRadius: QR_FRAME_RADIUS_PX,
        boxSizing: 'border-box',
      }}
    >
      {matrix === null ? null : <QrSvg matrix={matrix} size={size} />}
    </div>
  );
};

const QrSvg = ({
  matrix,
  size,
}: {
  readonly matrix: readonly (readonly boolean[])[];
  readonly size: number;
}): ReactElement => {
  const moduleSize = size / matrix.length;
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
    >
      {matrix.flatMap((row, rowIndex) =>
        row.map((dark, columnIndex) =>
          dark ? (
            <rect
              key={`${rowIndex}-${columnIndex}`}
              x={columnIndex * moduleSize}
              y={rowIndex * moduleSize}
              width={moduleSize}
              height={moduleSize}
              fill={DESIGN_PALETTE.black}
            />
          ) : null,
        ),
      )}
    </svg>
  );
};

const FALCOM_COPYRIGHT_NOTICE = 'Copyright © Nihon Falcom Corporation';

const formatBgmBarText = (nowPlaying: BgmNowPlayingDTO): string => {
  const text = `${nowPlaying.trackName} / ${nowPlaying.albumName}`;
  const needsCopyright = nowPlaying.artistNames.some((artistName) =>
    artistName.toLowerCase().includes('falcom'),
  );
  return needsCopyright ? `${text} / ${FALCOM_COPYRIGHT_NOTICE}` : text;
};

const BgmTrackReasonCard = ({
  reason,
}: {
  readonly reason: string | null;
}): ReactElement | null => {
  const [state, dispatch] = useReducer(bgmReasonCutinReducer, initialBgmReasonCutinState);
  const motionRef = useRef<HTMLDivElement>(null);
  const [clip, setClip] = useState<HTMLDivElement | null>(null);
  const [measurer, setMeasurer] = useState<HTMLSpanElement | null>(null);
  const { contentWidth: textWidth, containerWidth: clipWidth } = useBroadcastTextMeasurements({
    contentElement: measurer, containerElement: clip, measurementKey: state.text, observeFonts: true,
  });

  useEffect(() => {
    dispatch({ type: 'reasonChanged', text: reason });
  }, [reason]);

  useEffect(() => {
    if (state.phase !== 'entering') return;
    void motionRef.current?.getBoundingClientRect();
    const frame = requestAnimationFrame(() => {
      dispatch({ type: 'enteringFrame' });
    });
    return (): void => {
      cancelAnimationFrame(frame);
    };
  }, [state.phase, state.enteringCycle]);

  useEffect(() => {
    if ((state.phase !== 'entering' || !state.enteringReady) && state.phase !== 'leaving') return;
    const timer = window.setTimeout(
      () => {
        dispatch({ type: 'transitionEnded' });
      },
      BGM_REASON_CUTIN_DURATION_MS + 100,
    );
    return (): void => {
      window.clearTimeout(timer);
    };
  }, [state.phase, state.text, state.pendingText, state.enteringReady]);

  const text = state.text;
  const scrolling = text !== null && shouldScrollBgmCaption(textWidth, clipWidth);
  const transitioning = state.phase === 'entering' || state.phase === 'leaving';
  const visible = state.phase !== 'hidden';
  const transform = state.phase === 'entering' || state.phase === 'shown'
    ? state.phase === 'entering' && !state.enteringReady
      ? 'translateX(100%)'
      : 'translateX(0)'
    : 'translateX(100%)';

  if (state.phase === 'hidden') return null;

  return (
    <div
      data-testid="waiting-bgm-track-reason-clip"
      style={{
        position: 'absolute',
        left: BGM_REASON_CLIP_RECT.x,
        top: BGM_REASON_CLIP_RECT.y,
        width: BGM_REASON_CLIP_RECT.width,
        height: BGM_REASON_CLIP_RECT.height,
        overflow: 'hidden',
      }}
    >
      <div
        ref={motionRef}
        data-testid="waiting-bgm-track-reason-motion"
        data-phase={state.phase}
        onTransitionEnd={(event) => {
          if (event.target === event.currentTarget && event.propertyName === 'transform') {
            dispatch({ type: 'transitionEnded' });
          }
        }}
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: BGM_REASON_CARD_RECT.width,
          height: BGM_REASON_CARD_RECT.height,
          transform,
          transition: transitioning
            ? `transform ${BGM_REASON_CUTIN_DURATION_SECONDS}s ${state.phase === 'entering' ? 'ease-out' : 'ease-in'}`
            : 'none',
          visibility: visible ? 'visible' : 'hidden',
        }}
      >
        <DesignCard
          rect={{ x: 0, y: 0, width: BGM_REASON_CARD_RECT.width, height: BGM_REASON_CARD_RECT.height }}
          testId="waiting-bgm-track-reason"
        >
          <style>{BGM_REASON_KEYFRAMES}</style>
          <div
            ref={setClip}
            data-testid="waiting-bgm-track-reason-content"
            data-scrolling={scrolling ? 'true' : 'false'}
            style={{
              position: 'absolute',
              left: 30,
              width: BGM_REASON_CLIP_RECT.width - 30,
              top: 0,
              bottom: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-start',
              overflow: 'hidden',
            }}
          >
            {text === null ? null : scrolling ? (
              <div
                key={state.enteringCycle}
                data-testid="waiting-bgm-track-reason-marquee"
                style={{
                  display: 'flex',
                  width: 'max-content',
                  // animation の一括指定と animationDelay を混ぜない。文字幅の測り直しで一括指定の文字列だけが
                  // 変わると、React は変わらない animationDelay を書き直さず、一括指定の上書きで遅延が 0 に戻る。
                  animationName: 'waiting-bgm-reason-marquee',
                  animationDuration: `${bgmCaptionScrollDurationSeconds(textWidth)}s`,
                  animationTimingFunction: 'linear',
                  animationIterationCount: 'infinite',
                  // 初回の読み取り時間を確保するため、最初の周回だけスクロール開始を遅らせる。
                  animationDelay: `${BGM_REASON_MARQUEE_HOLD_SECONDS}s`,
                }}
              >
                <span data-testid="waiting-bgm-track-reason-text" style={{ ...BGM_REASON_TEXT_STYLE, paddingRight: 96 }}>{text}</span>
                <span aria-hidden style={{ ...BGM_REASON_TEXT_STYLE, paddingRight: 96 }}>{text}</span>
              </div>
            ) : (
              <span data-testid="waiting-bgm-track-reason-text" style={BGM_REASON_TEXT_STYLE}>{text}</span>
            )}
            {text === null ? null : (
              <span
                ref={setMeasurer}
                aria-hidden
                style={{ ...BGM_REASON_TEXT_STYLE, position: 'absolute', visibility: 'hidden' }}
              >
                {text}
              </span>
            )}
          </div>
        </DesignCard>
      </div>
    </div>
  );
};

const BgmBar = ({
  bgmStatus,
  frameOnly,
  graphicsAssets,
}: {
  readonly bgmStatus: BgmStatusDTO | undefined;
  readonly frameOnly: BgmBarFrameOnlyDTO | undefined;
  readonly graphicsAssets: GraphicsAssetsDTO | undefined;
}): ReactElement | null => {
  if (frameOnly?.enabled === true) {
    return (
      <>
        <BgmIcon graphicsAssets={graphicsAssets} />
        <DesignCard rect={BGM_BAR_RECT} testId="waiting-bgm-bar-frame-only" />
      </>
    );
  }
  if (bgmStatus?.playbackState !== 'playing' || bgmStatus.nowPlaying === null) {
    return null;
  }
  return (
    <>
      <BgmIcon graphicsAssets={graphicsAssets} />
      <BgmContent nowPlaying={bgmStatus.nowPlaying} />
    </>
  );
};

const BgmIconAttempt = ({ graphicsAssets }: { readonly graphicsAssets: GraphicsAssetsDTO | undefined }): ReactElement => {
  const src = graphicsAssets?.bgmIconUrl;
  const [failedUrl, setFailedUrl] = useState<string | undefined>(undefined);
  const style = {
    position: 'absolute' as const,
    left: BGM_ICON_RECT.x,
    top: BGM_ICON_RECT.y,
    width: BGM_ICON_RECT.width,
    height: BGM_ICON_RECT.height,
    objectFit: 'contain' as const,
    zIndex: 2,
  };
  if (failedUrl === src) {
    return <Music2 data-testid="waiting-bgm-icon" style={style} size="70%" />;
  }
  return <img data-testid="waiting-bgm-icon" alt="" src={src} style={style} onError={() => { setFailedUrl(src); }} />;
};

const BgmIcon = ({ graphicsAssets }: { readonly graphicsAssets: GraphicsAssetsDTO | undefined }): ReactElement => {
  const src = graphicsAssets?.bgmIconUrl;
  return src === undefined ? (
    <Music2 data-testid="waiting-bgm-icon" style={{ position: 'absolute', left: BGM_ICON_RECT.x, top: BGM_ICON_RECT.y, width: BGM_ICON_RECT.width, height: BGM_ICON_RECT.height, zIndex: 2 }} size="70%" />
  ) : (
    <BgmIconAttempt key={src} graphicsAssets={graphicsAssets} />
  );
};

const BgmContent = ({
  nowPlaying,
}: {
  readonly nowPlaying: BgmNowPlayingDTO;
}): ReactElement => {
  const text = formatBgmBarText(nowPlaying);
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  const [measurer, setMeasurer] = useState<HTMLSpanElement | null>(null);
  const { contentWidth: textWidth, containerWidth: barWidth } = useBroadcastTextMeasurements({
    contentElement: measurer, containerElement: bar, measurementKey: text, observeFonts: true,
  });

  const scrolling = shouldScrollBgmCaption(textWidth, barWidth);
  return (
    <DesignCard rect={BGM_BAR_RECT} testId="waiting-bgm-bar">
      <style data-testid="waiting-bgm-keyframes">{BGM_KEYFRAMES}</style>
      <div
        ref={setBar}
        data-testid="waiting-bgm-content"
        data-scrolling={scrolling ? 'true' : 'false'}
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: BGM_CONTENT_LEFT_PX,
          right: DESIGN_CARD_DEFAULT_RADIUS_PX,
          display: 'flex',
          alignItems: 'center',
          justifyContent: scrolling ? 'flex-start' : 'center',
          overflow: 'hidden',
        }}
      >
        {scrolling ? (
          <div
            data-testid="waiting-bgm-marquee"
            style={{
              display: 'flex',
              width: 'max-content',
              animation: `waiting-bgm-marquee ${bgmCaptionScrollDurationSeconds(
                textWidth,
              )}s linear infinite`,
            }}
          >
            <span data-testid="waiting-bgm-text" style={{ ...BGM_TEXT_STYLE, paddingRight: 96 }}>
              {text}
            </span>
            <span aria-hidden style={{ ...BGM_TEXT_STYLE, paddingRight: 96 }}>
              {text}
            </span>
          </div>
        ) : (
          <span data-testid="waiting-bgm-text" style={BGM_TEXT_STYLE}>
            {text}
          </span>
        )}
        <span
          ref={setMeasurer}
          aria-hidden
          style={{
            ...BGM_TEXT_STYLE,
            position: 'absolute',
            visibility: 'hidden',
          }}
        >
          {text}
        </span>
      </div>
    </DesignCard>
  );
};
