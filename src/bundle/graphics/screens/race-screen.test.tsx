
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type {
  GraphicsAssetsDTO,
  PerformerAccountDisplayDTO,
} from '@/application/graphics-display-settings-read-contract';
import type { ActiveRunDTO, TimerDisplayDTO } from '@/application/run-observation-contract';
import type { RenderableAspectRatio as AspectRatio } from '@/bundle/graphics/lib/resolve-aspect-ratio';
import { RaceScreen } from '@/bundle/graphics/screens/race-screen';
import type { GameDTO } from '@/domain/game/game';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import type { InfoBarSettingsDTO } from '@/domain/infobar/info-bar-settings';
import type { PerformerDTO } from '@/domain/performer/performer';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';
import type { RunnerStateDTO } from '@/domain/run/runner-state';

type RaceScreenProps =
  Parameters<typeof RaceScreen>[0];

afterEach(cleanup);

const createPerformer = (
  overrides: Partial<PerformerDTO> & { readonly id: string },
): PerformerDTO => ({
  id: overrides.id,
  displayName: overrides.displayName ?? overrides.id,
  role: overrides.role ?? 'runner',
  ...(overrides.x === undefined ? {} : { x: overrides.x }),
  ...(overrides.streamingChannel === undefined
    ? {}
    : { streamingChannel: overrides.streamingChannel }),
});

const createGame = (
  overrides: Partial<GameDTO> & { readonly id: string },
): GameDTO => ({
  id: overrides.id,
  title: overrides.title ?? 'ゲームタイトル',
  estimateSeconds: overrides.estimateSeconds ?? 3600,
  defaultPrepSeconds: overrides.defaultPrepSeconds ?? 300,
  performers: overrides.performers ?? [],
  ...(overrides.category === undefined ? {} : { category: overrides.category }),
  ...(overrides.platform === undefined ? {} : { platform: overrides.platform }),
});

const createEntry = (
  overrides: Partial<ProgressEntryDTO> & { readonly gameId: string },
): ProgressEntryDTO => ({
  gameId: overrides.gameId,
  status: overrides.status ?? 'scheduled',
});

const createTimer = (
  overrides: Partial<TimerDisplayDTO> = {},
): TimerDisplayDTO => ({
  gameId: overrides.gameId ?? 'current',
  elapsedSeconds: overrides.elapsedSeconds ?? 3723,
  status: overrides.status ?? 'running',
});

const createState = (
  performerId: string,
  status: RunnerStateDTO['status'],
  finishTimeSeconds?: number,
): RunnerStateDTO => ({
  performerId,
  status,
  pausedAccumulationSeconds: 0,
  ...(finishTimeSeconds === undefined ? {} : { finishTimeSeconds }),
});

const baseGame = (): GameDTO =>
  createGame({
    id: 'current',
    title: '英雄伝説 界の軌跡',
    category: 'Any%',
    platform: 'PC',
    performers: [
      createPerformer({
        id: 'r1',
        displayName: '走者1',
        role: 'runner',
        x: '@legacy_runner',
        streamingChannel: 'https://twitch.tv/runner1_twitch',
      }),
      createPerformer({
        id: 'r2',
        displayName: '走者2',
        role: 'runner',
        streamingChannel: 'twitch.tv/runner2_twitch',
      }),
      createPerformer({
        id: 'c1',
        displayName: '解説1',
        role: 'commentator',
        streamingChannel: 'twitch.tv/commentator1_twitch',
      }),
      createPerformer({
        id: 'c2',
        displayName: '解説2',
        role: 'commentator',
        streamingChannel: 'twitch.tv/commentator2_twitch',
      }),
    ],
  });

const fixture = (params: {
  readonly game?: GameDTO;
  readonly activeRun?: ActiveRunDTO | undefined;
  readonly aspectRatio?: AspectRatio;
  readonly now?: Date;
  readonly timerDisplay?: TimerDisplayDTO | undefined;
  readonly infoBarSettings?: InfoBarSettingsDTO | undefined;
  readonly graphicsAssets?: GraphicsAssetsDTO | undefined;
  readonly showDate?: boolean;
  readonly performerAccountDisplay?: PerformerAccountDisplayDTO | undefined;
} = {}): RaceScreenProps => {
  const game = params.game ?? baseGame();
  const next = createGame({ id: 'next', title: '次のゲーム' });
  const schedule: LiveScheduleDTO = {
    entries: [
      createEntry({ gameId: game.id, status: 'current' }),
      createEntry({ gameId: next.id, status: 'scheduled' }),
    ],
  };
  const catalog: GameCatalogDTO = { games: [game, next] };

  return {
    liveSchedule: schedule,
    gameCatalog: catalog,
    timerDisplay: params.timerDisplay ?? createTimer({ gameId: game.id }),
    infoBarSettings: params.infoBarSettings,
    layoutDisplaySettings: { showDate: params.showDate ?? false },
    performerAccountDisplay: params.performerAccountDisplay,
    activeRun: params.activeRun,
    graphicsAssets: params.graphicsAssets,
    now: params.now ?? new Date('2026-11-14T03:34:00.000Z'),
    aspectRatio: params.aspectRatio ?? '16:9',
  };
};

const px = (value: string): number => Number.parseFloat(value);

const hexToRgb = (value: string): string => {
  const hex = value.replace('#', '');
  return `rgb(${Number.parseInt(hex.slice(0, 2), 16)}, ${Number.parseInt(hex.slice(2, 4), 16)}, ${Number.parseInt(hex.slice(4, 6), 16)})`;
};

const TIMER_COLOR_CASES: readonly (readonly [
  TimerDisplayDTO['status'],
  string,
])[] = [
  ['notStarted', '#6b7280'],
  ['running', '#1a1a1a'],
  ['paused', '#b45309'],
  ['finished', '#15803d'],
  ['forfeit', '#b91c1c'],
];

describe('RaceScreen', () => {
  it.each(['8:5', '21:9'] as const)('未対応の %s は並走画面で 16:9 として表示する', (aspectRatio) => {
    render(<RaceScreen {...fixture({ aspectRatio })} />);
    expect(screen.getByTestId('race-bottom-area').getAttribute('data-aspect-ratio')).toBe('16:9');
  });

  it('外部画像が未設定でも role icon は中立 fallback を出し、全解説カードは実線になる', () => {
    render(<RaceScreen {...fixture()} />);
    const runnerIcon = screen.getByTestId('race-runner-r1-role-icon');
    const commentator = screen.getByTestId('race-commentator-c1');
    const commentatorIcon = screen.getByTestId('race-commentator-c1-role-icon');

    expect(runnerIcon.tagName).toBe('DIV');
    expect(commentatorIcon.tagName).toBe('DIV');
    expect(commentator.querySelector('rect[stroke-dasharray]')).toBeNull();
    expect(
      screen
        .getByTestId('race-commentator-c2')
        .querySelector('rect[stroke-dasharray]'),
    ).toBeNull();
  });

  it('外部画像を設定すると role icon は IMG として指定した src を描画する', () => {
    render(
      <RaceScreen
        {...fixture({
          graphicsAssets: {
            runnerIconUrl: 'https://cdn.example.test/runner.png',
            commentatorIconUrl: 'https://cdn.example.test/commentator.png',
          },
        })}
      />,
    );

    const runnerIcon = screen.getByTestId('race-runner-r1-role-icon');
    const commentatorIcon = screen.getByTestId('race-commentator-c1-role-icon');

    expect(runnerIcon.tagName).toBe('IMG');
    expect(runnerIcon.getAttribute('src')).toBe('https://cdn.example.test/runner.png');
    expect(commentatorIcon.tagName).toBe('IMG');
    expect(commentatorIcon.getAttribute('src')).toBe('https://cdn.example.test/commentator.png');
  });

  it('配信欄は Twitch handle を表示し、アイコンは枠内に収まり文字ボックスは水平中心に保たれる', () => {
    render(<RaceScreen {...fixture()} />);
    const channel = screen.getByTestId('race-runner-r1-channel-streaming-handle');

    expect(channel.textContent).toBe('runner1_twitch');
    const frame = screen.getByTestId('race-runner-r1-channel-frame');
    // Twitch URL は twitch と解釈し、同梱アイコン(svg)を枠内左端に出す。
    const icon = screen.getByTestId('race-runner-r1-channel-streaming-platform');
    expect(icon.getAttribute('data-platform')).toBe('twitch');
    expect(icon.querySelector('svg')).not.toBeNull();
    expect(px(icon.style.width)).toBeLessThan(px(frame.style.height));
    // 対称リザーブ: 文字ボックスが枠の水平中心にあることを不変条件で確認する。
    const left = px(channel.style.left);
    const width = px(channel.style.width);
    expect(left).toBeCloseTo(px(frame.style.width) - (left + width), 3);

    // クロスフェードでは非可視スロットのハンドルも DOM に残る(透明 + aria-hidden)ため、
    // カード全体の textContent に旧データの X ハンドルが含まれないことは検証できない。
    // 代わりにスロットの opacity / aria-hidden / frame の data-account-source で状態を固定する。
    const streamingSlot = screen.getByTestId('race-runner-r1-channel-streaming');
    const xSlot = screen.getByTestId('race-runner-r1-channel-x');
    expect(streamingSlot.style.opacity).toBe('1');
    expect(streamingSlot.getAttribute('aria-hidden')).toBe('false');
    expect(xSlot.style.opacity).toBe('0');
    expect(xSlot.getAttribute('aria-hidden')).toBe('true');
    expect(frame.getAttribute('data-account-source')).toBe('streaming');
  });

  it('両方登録済みなら周期経過ごとに配信先と X をクロスフェードで交互表示する', () => {
    const game = createGame({
      id: 'current',
      performers: [
        createPerformer({
          id: 'r1',
          role: 'runner',
          streamingChannel: 'twitch:runner1_twitch',
          x: '@runner1_x',
        }),
      ],
    });
    const { rerender } = render(
      <RaceScreen
        {...fixture({
          game,
          performerAccountDisplay: { rotationIntervalSeconds: 15 },
          now: new Date(0),
        })}
      />,
    );
    const streamingSlot = screen.getByTestId('race-runner-r1-channel-streaming');
    const xSlot = screen.getByTestId('race-runner-r1-channel-x');
    expect(
      screen.getByTestId('race-runner-r1-channel-frame').getAttribute('data-account-source'),
    ).toBe('streaming');
    // DOM 上のスロット順序は可視状態に依存せず常に [streaming, x]。now=0(streaming 可視)時点でも確認する。
    expect(
      Array.from(screen.getByTestId('race-runner-r1-channel-frame').children).map(
        (child) => child.getAttribute('data-account-source'),
      ),
    ).toEqual(['streaming', 'x']);

    rerender(
      <RaceScreen
        {...fixture({
          game,
          performerAccountDisplay: { rotationIntervalSeconds: 15 },
          now: new Date(15_000),
        })}
      />,
    );
    expect(screen.getByTestId('race-runner-r1-channel-streaming')).toBe(streamingSlot);
    expect(screen.getByTestId('race-runner-r1-channel-x')).toBe(xSlot);
    expect(streamingSlot.style.opacity).toBe('0');
    expect(streamingSlot.getAttribute('aria-hidden')).toBe('true');
    expect(xSlot.style.opacity).toBe('1');
    expect(xSlot.getAttribute('aria-hidden')).toBe('false');
    expect(
      screen.getByTestId('race-runner-r1-channel-frame').getAttribute('data-account-source'),
    ).toBe('x');
    expect(screen.getByTestId('race-runner-r1-channel-x-handle').textContent).toBe('runner1_x');
    // now=15_000(x 可視)時点でも DOM 順序は [streaming, x] のまま変わらない。
    expect(
      Array.from(screen.getByTestId('race-runner-r1-channel-frame').children).map(
        (child) => child.getAttribute('data-account-source'),
      ),
    ).toEqual(['streaming', 'x']);

    rerender(
      <RaceScreen
        {...fixture({
          game,
          performerAccountDisplay: { rotationIntervalSeconds: 15 },
          now: new Date(30_000),
        })}
      />,
    );
    expect(screen.getByTestId('race-runner-r1-channel-streaming')).toBe(streamingSlot);
    expect(screen.getByTestId('race-runner-r1-channel-x')).toBe(xSlot);
    expect(streamingSlot.style.opacity).toBe('1');
    expect(streamingSlot.getAttribute('aria-hidden')).toBe('false');
    expect(xSlot.style.opacity).toBe('0');
    expect(xSlot.getAttribute('aria-hidden')).toBe('true');
    expect(
      screen.getByTestId('race-runner-r1-channel-frame').getAttribute('data-account-source'),
    ).toBe('streaming');

    const frameChildren = Array.from(
      screen.getByTestId('race-runner-r1-channel-frame').children,
    );
    expect(frameChildren.map((child) => child.getAttribute('data-account-source'))).toEqual([
      'streaming',
      'x',
    ]);
  });

  it('finished かつ確定値ありだけタイムを出し、forfeit は通常内容を保つ', () => {
    const activeRun: ActiveRunDTO = {
      run: {
        gameId: 'current',
        correctionOffsetSeconds: 0,
        runnerStates: [
          createState('r1', 'finished', 3661),
          createState('r2', 'forfeit', 999),
        ],
      },
    };
    render(<RaceScreen {...fixture({ activeRun })} />);

    expect(screen.getByTestId('race-runner-r1-finish').textContent).toBe('01:01:01');
    expect(screen.getByTestId('race-runner-r2-finish').textContent).toBe('');
    expect(
      screen.getByTestId('race-runner-r2-channel-streaming-handle').textContent,
    ).toBe('runner2_twitch');
    expect(screen.getByTestId('race-runner-r2-name').textContent).toBe('走者2');

    cleanup();
    render(
      <RaceScreen
        {...fixture({
          activeRun: {
            run: {
              gameId: 'current',
              correctionOffsetSeconds: 0,
              runnerStates: [
                createState('r1', 'finished'),
                createState('r2', 'running', 999),
              ],
            },
          },
        })}
      />,
    );
    expect(screen.getByTestId('race-runner-r1-finish').textContent).toBe('');
    expect(screen.getByTestId('race-runner-r2-finish').textContent).toBe('');
  });

  it('3走者を 16:9 比率の上段 grid に全員残し、取り込み枠の塗りは描画しない', () => {
    const game = createGame({
      id: 'current',
      performers: Array.from({ length: 3 }, (_, index) =>
        createPerformer({ id: `r${index}`, role: 'runner' }),
      ),
    });
    render(<RaceScreen {...fixture({ game })} />);

    expect(screen.queryAllByTestId(/race-runner-r\d-capture/)).toHaveLength(0);
    const runnerPositions = screen.getAllByTestId(/race-runner-r\d-position/);
    expect(runnerPositions).toHaveLength(3);
    expect(
      screen.getAllByTestId(/race-runner-r\d-position/).every((position) => {
        const scale = Number(position.getAttribute('data-grid-scale'));
        return scale > 0 && scale < 1;
      }),
    ).toBe(true);
  });

  it('3人以上の解説は全員 grid に残り、scale は 0 超 1 未満で全員実線を保つ', () => {
    const game = createGame({
      id: 'current',
      performers: Array.from({ length: 3 }, (_, index) =>
        createPerformer({ id: `c${index}`, role: 'commentator' }),
      ),
    });
    render(<RaceScreen {...fixture({ game, aspectRatio: '4:3' })} />);

    const positions = screen.getAllByTestId(/race-commentator-c\d-position/);
    expect(positions).toHaveLength(3);
    expect(
      positions.every((position) => {
        const scale = Number(position.getAttribute('data-grid-scale'));
        return scale > 0 && scale < 1;
      }),
    ).toBe(true);
    expect(
      screen.getAllByTestId(/race-commentator-c\d$/).every((card) =>
        card.querySelector('rect[stroke-dasharray]') === null,
      ),
    ).toBe(true);
  });

  it('4:3 ではカテゴリ・プラットフォームを表示する', () => {
    render(<RaceScreen {...fixture({ aspectRatio: '4:3' })} />);

    expect(screen.getByTestId('race-category').textContent).toBe('Any%');
    expect(screen.getByTestId('race-platform').textContent).toBe('PC');
  });

  it('ゲーム ID 切替時のみ走者と解説を remount して stagger animation を再生する', () => {
    const { rerender } = render(<RaceScreen {...fixture()} />);
    const runners = screen.getByTestId('race-runners');
    const commentators = screen.getByTestId('race-commentators');
    const first = screen.getByTestId('race-runner-r1-position');

    expect(first.style.animationName).toBe('performer-card-in');
    expect(first.style.animationDuration).toBe('0.4s');
    expect(first.style.animationTimingFunction).toBe('ease-out');
    expect(first.style.animationFillMode).toBe('both');
    expect(first.style.animationDelay).toBe('0s');
    expect(screen.getByTestId('race-runner-r2-position').style.animationDelay).toBe('0.15s');
    rerender(<RaceScreen {...fixture({ now: new Date('2026-11-14T03:35:00.000Z') })} />);
    expect(screen.getByTestId('race-runners')).toBe(runners);
    expect(screen.getByTestId('race-commentators')).toBe(commentators);

    const changed = createGame({ ...baseGame(), id: 'changed' });
    rerender(<RaceScreen {...fixture({ game: changed })} />);
    expect(screen.getByTestId('race-runners')).not.toBe(runners);
    expect(screen.getByTestId('race-commentators')).not.toBe(commentators);
  });

  it('現在ゲームの経過時間と予定タイムを hh:mm:ss で表示する', () => {
    render(
      <RaceScreen
        {...fixture({
          game: createGame({ id: 'current', estimateSeconds: 45_296 }),
          timerDisplay: createTimer({ elapsedSeconds: 3_723 }),
        })}
      />,
    );

    expect(screen.getByTestId('race-timer').textContent).toBe('01:02:03');
    expect(screen.getByTestId('race-estimate').textContent).toBe(
      '予定タイム 12:34:56',
    );
  });

  it.each(TIMER_COLOR_CASES)(
    'タイマー status=%s の色を保持する',
    (status, expectedColor) => {
      render(
        <RaceScreen
          {...fixture({ timerDisplay: createTimer({ status }) })}
        />,
      );
      expect(screen.getByTestId('race-timer').style.color).toBe(
        hexToRgb(expectedColor),
      );
    },
  );

  it('4:3 の時計も showDate off/on と設定未取得時の既定 on を反映する', () => {
    const now = new Date('2026-11-14T03:34:56.000Z');
    render(<RaceScreen {...fixture({ aspectRatio: '4:3', now, showDate: false })} />);
    expect(screen.getByTestId('race-clock').textContent).toBe('12:34');

    cleanup();
    render(<RaceScreen {...fixture({ aspectRatio: '4:3', now, showDate: true })} />);
    expect(screen.getByTestId('race-clock').textContent).toBe(
      '2026/11/14 12:34',
    );

    cleanup();
    render(
      <RaceScreen
        {...fixture({ aspectRatio: '4:3', now })}
        layoutDisplaySettings={undefined}
      />,
    );
    expect(screen.getByTestId('race-clock').textContent).toBe(
      '2026/11/14 12:34',
    );
  });

  it('情報バーの重複 item、日時 ON、未取得 Replicant を安全に描画する', () => {
    const infoBarSettings: InfoBarSettingsDTO = {
      displayMode: 'parallel',
      items: ['重複', '重複'],
    };
    render(
      <RaceScreen
        liveSchedule={undefined}
        gameCatalog={undefined}
        timerDisplay={undefined}
        infoBarSettings={infoBarSettings}
        layoutDisplaySettings={{ showDate: true }}
        performerAccountDisplay={undefined}
        activeRun={undefined}
        now={new Date('2026-11-14T03:34:00.000Z')}
        aspectRatio="16:9"
      />,
    );

    expect(screen.getByTestId('race-clock').textContent).toBe('2026/11/14 12:34');
    expect(screen.getByTestId('race-timer').textContent).toBe('00:00:00');
    expect(screen.getByTestId('race-info-bar-item-0')).toBeTruthy();
    expect(screen.getByTestId('race-info-bar-item-1')).toBeTruthy();
    expect(screen.queryByTestId('race-info-bar-next-divider')).toBeNull();
  });
});
