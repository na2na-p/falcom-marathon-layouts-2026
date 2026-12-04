import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type {
  GraphicsAssetsDTO,
  PerformerAccountDisplayDTO,
} from '@/application/graphics-display-settings-read-contract';
import type { TimerDisplayDTO } from '@/application/run-observation-contract';
import type { DeepReadonly } from '@/bundle/graphics/lib/deep-readonly';
import type { RenderableAspectRatio as AspectRatio } from '@/bundle/graphics/lib/resolve-aspect-ratio';
import type { SingleScreenProps } from '@/bundle/graphics/screens/single-screen';
import { SingleScreen } from '@/bundle/graphics/screens/single-screen';
import type { GameDTO } from '@/domain/game/game';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';
import type { InfoBarSettingsDTO } from '@/domain/infobar/info-bar-settings';
import type { PerformerDTO } from '@/domain/performer/performer';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';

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
): DeepReadonly<GameDTO> => ({
  id: overrides.id,
  title: overrides.title ?? 'ゲームタイトル',
  estimateSeconds: overrides.estimateSeconds ?? 45296,
  defaultPrepSeconds: overrides.defaultPrepSeconds ?? 300,
  performers: overrides.performers ?? [],
  ...(overrides.category === undefined ? {} : { category: overrides.category }),
  ...(overrides.platform === undefined ? {} : { platform: overrides.platform }),
});

const createEntry = (
  overrides: Partial<ProgressEntryDTO> & { readonly gameId: string },
): DeepReadonly<ProgressEntryDTO> => ({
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

const baseGame = (): DeepReadonly<GameDTO> =>
  createGame({
    id: 'current',
    title: '英雄伝説 界の軌跡',
    category: 'Any%',
    platform: 'PC',
    performers: [
      createPerformer({
        id: 'runner',
        displayName: '走者',
        role: 'runner',
        x: '@legacy_x',
        streamingChannel: 'https://www.twitch.tv/runner_twitch',
      }),
      createPerformer({
        id: 'commentator',
        displayName: '解説者',
        role: 'commentator',
        streamingChannel: 'twitch.tv/commentator_twitch',
      }),
    ],
  });

const fixture = (params: {
  readonly game?: GameDTO;
  readonly aspectRatio?: AspectRatio;
  readonly now?: Date;
  readonly timerDisplay?: TimerDisplayDTO | undefined;
  readonly infoBarSettings?: InfoBarSettingsDTO | undefined;
  readonly graphicsAssets?: GraphicsAssetsDTO | undefined;
  readonly showDate?: boolean;
  readonly performerAccountDisplay?: PerformerAccountDisplayDTO | undefined;
} = {}): DeepReadonly<SingleScreenProps> => {
  const game = params.game ?? baseGame();
  const next = createGame({ id: 'next', title: '次のゲーム' });
  const schedule: DeepReadonly<LiveScheduleDTO> = {
    entries: [
      createEntry({ gameId: game.id, status: 'current' }),
      createEntry({ gameId: next.id, status: 'scheduled' }),
    ],
  };
  const catalog: DeepReadonly<GameCatalogDTO> = { games: [game, next] };

  return {
    liveSchedule: schedule,
    gameCatalog: catalog,
    timerDisplay: params.timerDisplay ?? createTimer({ gameId: game.id }),
    infoBarSettings: params.infoBarSettings,
    graphicsAssets: params.graphicsAssets,
    layoutDisplaySettings: { showDate: params.showDate ?? false },
    performerAccountDisplay: params.performerAccountDisplay,
    now: params.now ?? new Date('2026-11-14T03:34:00.000Z'),
    aspectRatio: params.aspectRatio ?? '16:9',
  };
};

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

describe('SingleScreen', () => {
  it('21:9 は専用画面で出演者を映像の外に表示する', () => {
    render(<SingleScreen {...fixture({ aspectRatio: '21:9' })} />);
    expect(screen.getByTestId('kuro-screen')).toBeTruthy();
    expect(screen.getByTestId('kuro-performer-runner')).toBeTruthy();
    expect(screen.getByTestId('kuro-performer-commentator')).toBeTruthy();
  });

  it('21:9 は同じ役割の複数人を省略せず空カードを作らない', () => {
    const game = createGame({ id: 'current', performers: [
      createPerformer({ id: 'a' }), createPerformer({ id: 'b' }),
      createPerformer({ id: 'c' }), createPerformer({ id: 'd' }),
    ] });
    render(<SingleScreen {...fixture({ aspectRatio: '21:9', game })} />);
    for (const id of ['a', 'b', 'c', 'd']) expect(screen.getByTestId(`kuro-performer-${id}`)).toBeTruthy();
    expect(screen.queryAllByTestId(/^kuro-performer-/)).toHaveLength(4);
  });

  it.each(['16:9', '4:3', '8:5', '21:9'] as const)('%s でも取り込み範囲の塗りつぶし要素を描画しない', (aspectRatio) => {
    render(<SingleScreen {...fixture({ aspectRatio })} />);

    expect(screen.queryByTestId('single-capture-range')).toBeNull();
    expect(screen.queryByTestId('kuro-capture-range')).toBeNull();
  });

  it('外部画像が未設定でも role icon は中立 fallback を出し、解説カードは実線になる', () => {
    render(<SingleScreen {...fixture()} />);
    const runner = screen.getByTestId('single-performer-runner');
    const commentator = screen.getByTestId('single-performer-commentator');
    const runnerIcon = screen.getByTestId('single-performer-runner-role-icon');

    expect(runner.style.border).toBe('');
    expect(runnerIcon.tagName).toBe('DIV');
    expect(commentator.querySelector('rect[stroke-dasharray]')).toBeNull();
  });

  it('外部画像を設定すると role icon は IMG として指定した src を描画する', () => {
    render(
      <SingleScreen
        {...fixture({
          graphicsAssets: {
            runnerIconUrl: 'https://cdn.example.test/runner.png',
            commentatorIconUrl: 'https://cdn.example.test/commentator.png',
          },
        })}
      />,
    );

    const runnerIcon = screen.getByTestId('single-performer-runner-role-icon');
    const commentatorIcon = screen.getByTestId('single-performer-commentator-role-icon');

    expect(runnerIcon.tagName).toBe('IMG');
    expect(runnerIcon.getAttribute('src')).toBe('https://cdn.example.test/runner.png');
    expect(commentatorIcon.tagName).toBe('IMG');
    expect(commentatorIcon.getAttribute('src')).toBe('https://cdn.example.test/commentator.png');
  });

  it('名前・仕切り・配信欄の位置は走者と解説で index による差を持たない', () => {
    render(<SingleScreen {...fixture()} />);
    const runnerName = screen.getByTestId('single-performer-runner-name');
    const commentatorName = screen.getByTestId('single-performer-commentator-name');
    const runnerDivider = screen.getByTestId('single-performer-runner-divider');
    const commentatorDivider = screen.getByTestId('single-performer-commentator-divider');
    const runnerChannel = screen.getByTestId('single-performer-runner-channel-frame');
    const commentatorChannel = screen.getByTestId('single-performer-commentator-channel-frame');

    expect(runnerName.style.left).toBe(commentatorName.style.left);
    expect(runnerName.style.width).toBe(commentatorName.style.width);
    expect(runnerName.style.top).toBe(commentatorName.style.top);

    expect(runnerDivider.style.top).toBe(commentatorDivider.style.top);

    expect(runnerChannel.style.left).toBe(commentatorChannel.style.left);
    expect(runnerChannel.style.top).toBe(commentatorChannel.style.top);
  });

  it('3人目(index2)も名前 rect は 1 人目と同じ位置になる', () => {
    const game = createGame({
      id: 'current',
      performers: [
        createPerformer({ id: 'p0', displayName: '走者A', role: 'runner' }),
        createPerformer({ id: 'p1', displayName: '走者B', role: 'runner' }),
        createPerformer({ id: 'p2', displayName: '走者C', role: 'runner' }),
      ],
    });
    render(<SingleScreen {...fixture({ game })} />);

    const first = screen.getByTestId('single-performer-p0-name');
    const third = screen.getByTestId('single-performer-p2-name');

    expect(third.style.left).toBe(first.style.left);
    expect(third.style.width).toBe(first.style.width);
    expect(third.style.top).toBe(first.style.top);
  });

  it('出演者が少なくても走者と解説者の固定スロットを保ち、空き枠は描画しない', () => {
    const fullGame = createGame({
      id: 'current',
      performers: [
        createPerformer({ id: 'runner', role: 'runner' }),
        createPerformer({ id: 'commentator-1', role: 'commentator' }),
        createPerformer({ id: 'commentator-2', role: 'commentator' }),
      ],
    });
    const fullRender = render(<SingleScreen {...fixture({ game: fullGame })} />);
    const fullRunner = screen.getByTestId('single-performer-runner-position');
    const fullCommentator = screen.getByTestId('single-performer-commentator-1-position');
    const runnerPosition = [fullRunner.style.top, fullRunner.style.left];
    const commentatorPosition = [fullCommentator.style.top, fullCommentator.style.left];

    fullRender.unmount();
    const partialGame = createGame({
      id: 'current',
      performers: [
        createPerformer({ id: 'runner', role: 'runner' }),
        createPerformer({ id: 'commentator-1', role: 'commentator' }),
      ],
    });
    render(<SingleScreen {...fixture({ game: partialGame })} />);

    const partialRunner = screen.getByTestId('single-performer-runner-position');
    const partialCommentator = screen.getByTestId('single-performer-commentator-1-position');
    expect([partialRunner.style.top, partialRunner.style.left]).toEqual(runnerPosition);
    expect([partialCommentator.style.top, partialCommentator.style.left]).toEqual(commentatorPosition);
    expect(screen.queryByTestId('single-performer-commentator-2-position')).toBeNull();
  });

  it('タイトルは太字(fontWeight: 700)で表示する', () => {
    render(<SingleScreen {...fixture()} />);
    const title = screen.getByTestId('single-game-title');

    expect(title.style.fontWeight).toBe('700');
  });

  it('配信欄は streamingChannel の Twitch handle のみを表示する', () => {
    render(<SingleScreen {...fixture()} />);

    expect(
      screen.getByTestId('single-performer-runner-channel-streaming-handle')
        .textContent,
    ).toBe('runner_twitch');
    expect(
      screen.getByTestId('single-performer-commentator-channel-streaming-handle')
        .textContent,
    ).toBe('commentator_twitch');

    // クロスフェードでは非可視スロットのハンドルも DOM に残る(透明 + aria-hidden)ため、
    // カード全体の textContent に X ハンドルが含まれないことは検証できない。
    // 代わりにスロットの opacity / aria-hidden / frame の data-account-source で状態を固定する。
    const streamingSlot = screen.getByTestId('single-performer-runner-channel-streaming');
    const xSlot = screen.getByTestId('single-performer-runner-channel-x');
    const frame = screen.getByTestId('single-performer-runner-channel-frame');
    expect(streamingSlot.style.opacity).toBe('1');
    expect(streamingSlot.getAttribute('aria-hidden')).toBe('false');
    expect(xSlot.style.opacity).toBe('0');
    expect(xSlot.getAttribute('aria-hidden')).toBe('true');
    expect(frame.getAttribute('data-account-source')).toBe('streaming');
  });

  it('platform:handle 記法の配信欄は同梱アイコン(svg) + ハンドルで表示する', () => {
    const game = createGame({
      id: 'current',
      performers: [
        createPerformer({
          id: 'runner',
          role: 'runner',
          streamingChannel: 'youtube:だみー-架空ゲームクリア済',
        }),
        createPerformer({
          id: 'commentator',
          role: 'commentator',
          streamingChannel: 'nicovideo:000000',
        }),
      ],
    });
    render(<SingleScreen {...fixture({ game })} />);

    // ハンドルは文字列、プラットフォームは同梱 svg アイコンで示す(textContent はハンドルのみ)。
    const runnerHandle = screen.getByTestId('single-performer-runner-channel-streaming-handle');
    const runnerIcon = screen.getByTestId('single-performer-runner-channel-streaming-platform');
    const frame = screen.getByTestId('single-performer-runner-channel-frame');
    expect(runnerHandle.textContent).toBe('だみー-架空ゲームクリア済');
    expect(runnerIcon.getAttribute('data-platform')).toBe('youtube');
    expect(runnerIcon.getAttribute('role')).toBe('img');
    expect(runnerIcon.getAttribute('aria-label')).toBe('YouTube');
    expect(runnerIcon.textContent).toBe('');
    expect(runnerIcon.querySelector('svg')).not.toBeNull();
    // アイコンは枠高さの 7 割の正方形を左端に置き、ハンドルは残り幅を使う。
    expect(runnerIcon.style.width).toBe(runnerIcon.style.height);
    expect(parseFloat(runnerHandle.style.left)).toBeGreaterThan(parseFloat(runnerIcon.style.width));
    // 対称リザーブ: 文字ボックスの左端(reserve)から右端までの残り幅が reserve と一致する
    // (= 文字ボックスが枠の水平中心に据えられている)。
    const left = parseFloat(runnerHandle.style.left);
    const width = parseFloat(runnerHandle.style.width);
    expect(left).toBeCloseTo(parseFloat(frame.style.width) - (left + width), 3);

    const commentatorIcon = screen.getByTestId(
      'single-performer-commentator-channel-streaming-platform',
    );
    expect(commentatorIcon.getAttribute('data-platform')).toBe('nicovideo');
    expect(commentatorIcon.querySelector('svg')).not.toBeNull();
    expect(
      screen.getByTestId('single-performer-commentator-channel-streaming-handle')
        .textContent,
    ).toBe('000000');
  });

  it('prefix も URL も無い配信欄はアイコンを出さずハンドルをそのまま表示する', () => {
    const game = createGame({
      id: 'current',
      performers: [
        createPerformer({ id: 'runner', role: 'runner', streamingChannel: '@bare_handle' }),
      ],
    });
    render(<SingleScreen {...fixture({ game })} />);

    expect(
      screen.queryByTestId('single-performer-runner-channel-streaming-platform'),
    ).toBeNull();
    const handle = screen.getByTestId('single-performer-runner-channel-streaming-handle');
    expect(handle.textContent).toBe('bare_handle');
  });

  it('ハンドルの無い platform:handle 記法はアイコンを出さず空文字のまま描画する', () => {
    const game = createGame({
      id: 'current',
      performers: [
        createPerformer({ id: 'runner', role: 'runner', streamingChannel: 'twitch:' }),
      ],
    });
    render(<SingleScreen {...fixture({ game })} />);

    expect(
      screen.queryByTestId('single-performer-runner-channel-streaming-platform'),
    ).toBeNull();
    const handle = screen.getByTestId('single-performer-runner-channel-streaming-handle');
    expect(handle.textContent).toBe('');
  });

  it('配信先が未登録でも X が登録されていれば X を固定表示する', () => {
    const game = createGame({
      id: 'current',
      performers: [
        createPerformer({
          id: 'runner',
          role: 'runner',
          x: '@only_x',
        }),
      ],
    });
    render(<SingleScreen {...fixture({ game })} />);

    const xHandle = screen.getByTestId('single-performer-runner-channel-x-handle');
    const xIcon = screen.getByTestId('single-performer-runner-channel-x-platform');
    const frame = screen.getByTestId('single-performer-runner-channel-frame');
    expect(xHandle.textContent).toBe('only_x');
    expect(xIcon.getAttribute('data-platform')).toBe('x');
    expect(frame.getAttribute('data-account-source')).toBe('x');
    expect(screen.queryByTestId('single-performer-runner-channel-streaming')).toBeNull();
    // 対称リザーブ後でも文字ボックスは枠の水平中心に据えられる。
    const left = parseFloat(xHandle.style.left);
    const width = parseFloat(xHandle.style.width);
    expect(left).toBeCloseTo(parseFloat(frame.style.width) - (left + width), 3);
  });

  it('両方登録済みなら周期経過ごとに配信先と X をクロスフェードで交互表示する', () => {
    const game = createGame({
      id: 'current',
      performers: [
        createPerformer({
          id: 'runner',
          role: 'runner',
          streamingChannel: 'twitch:runner_twitch',
          x: '@runner_x',
        }),
      ],
    });
    const { rerender } = render(
      <SingleScreen
        {...fixture({
          game,
          performerAccountDisplay: { rotationIntervalSeconds: 15 },
          now: new Date(0),
        })}
      />,
    );

    const streamingSlot = screen.getByTestId('single-performer-runner-channel-streaming');
    const xSlot = screen.getByTestId('single-performer-runner-channel-x');
    const frame = screen.getByTestId('single-performer-runner-channel-frame');
    expect(streamingSlot.style.opacity).toBe('1');
    expect(streamingSlot.getAttribute('aria-hidden')).toBe('false');
    expect(xSlot.style.opacity).toBe('0');
    expect(xSlot.getAttribute('aria-hidden')).toBe('true');
    expect(frame.getAttribute('data-account-source')).toBe('streaming');
    expect(
      screen.getByTestId('single-performer-runner-channel-streaming-handle').textContent,
    ).toBe('runner_twitch');
    expect(
      screen.getByTestId('single-performer-runner-channel-x-handle').textContent,
    ).toBe('runner_x');
    expect(streamingSlot.style.transition).toContain('opacity');
    expect(streamingSlot.style.transition).toContain('0.6s');
    // DOM 上のスロット順序は可視状態に依存せず常に [streaming, x]。now=0(streaming 可視)時点でも確認する。
    expect(
      Array.from(frame.children).map((child) => child.getAttribute('data-account-source')),
    ).toEqual(['streaming', 'x']);

    rerender(
      <SingleScreen
        {...fixture({
          game,
          performerAccountDisplay: { rotationIntervalSeconds: 15 },
          now: new Date(15_000),
        })}
      />,
    );
    expect(screen.getByTestId('single-performer-runner-channel-streaming')).toBe(streamingSlot);
    expect(screen.getByTestId('single-performer-runner-channel-x')).toBe(xSlot);
    expect(streamingSlot.style.opacity).toBe('0');
    expect(streamingSlot.getAttribute('aria-hidden')).toBe('true');
    expect(xSlot.style.opacity).toBe('1');
    expect(xSlot.getAttribute('aria-hidden')).toBe('false');
    expect(
      screen.getByTestId('single-performer-runner-channel-frame').getAttribute(
        'data-account-source',
      ),
    ).toBe('x');
    // now=15_000(x 可視)時点でも DOM 順序は [streaming, x] のまま変わらない。
    expect(
      Array.from(screen.getByTestId('single-performer-runner-channel-frame').children).map(
        (child) => child.getAttribute('data-account-source'),
      ),
    ).toEqual(['streaming', 'x']);

    rerender(
      <SingleScreen
        {...fixture({
          game,
          performerAccountDisplay: { rotationIntervalSeconds: 15 },
          now: new Date(30_000),
        })}
      />,
    );
    expect(screen.getByTestId('single-performer-runner-channel-streaming')).toBe(streamingSlot);
    expect(screen.getByTestId('single-performer-runner-channel-x')).toBe(xSlot);
    expect(streamingSlot.style.opacity).toBe('1');
    expect(streamingSlot.getAttribute('aria-hidden')).toBe('false');
    expect(xSlot.style.opacity).toBe('0');
    expect(xSlot.getAttribute('aria-hidden')).toBe('true');
    expect(
      screen.getByTestId('single-performer-runner-channel-frame').getAttribute(
        'data-account-source',
      ),
    ).toBe('streaming');

    // DOM 上のスロット順序は常に [streaming, x](時刻を変えても不変)。
    const frameChildren = Array.from(
      screen.getByTestId('single-performer-runner-channel-frame').children,
    );
    expect(frameChildren.map((child) => child.getAttribute('data-account-source'))).toEqual([
      'streaming',
      'x',
    ]);
  });

  it('複数配信先と X をシート順に 3 スロットで巡回表示する', () => {
    const game = createGame({
      id: 'current',
      performers: [
        createPerformer({
          id: 'runner',
          role: 'runner',
          streamingChannel: 'twitch:aaa,youtube:bbb',
          x: '@ccc',
        }),
      ],
    });
    const props = fixture({ game, performerAccountDisplay: { rotationIntervalSeconds: 15 }, now: new Date(0) });
    const { rerender } = render(<SingleScreen {...props} />);
    const frame = screen.getByTestId('single-performer-runner-channel-frame');
    const slots = ['streaming', 'streaming-2', 'x'].map((id) =>
      screen.getByTestId(`single-performer-runner-channel-${id}`),
    );
    expect(Array.from(frame.children)).toEqual(slots);
    expect(screen.getByTestId('single-performer-runner-channel-streaming-2-platform')
      .getAttribute('data-platform')).toBe('youtube');
    for (const [now, visibleIndex] of [[0, 0], [15_000, 1], [30_000, 2], [45_000, 0]] as const) {
      rerender(<SingleScreen {...props} now={new Date(now)} />);
      expect(screen.getByTestId('single-performer-runner-channel-frame')).toBe(frame);
      expect(frame.getAttribute('data-account-source')).toBe(['streaming', 'streaming-2', 'x'][visibleIndex]);
      slots.forEach((slot, index) => { expect(frame.children.item(index)).toBe(slot); });
      slots.forEach((slot, index) => {
        expect(slot.style.opacity).toBe(index === visibleIndex ? '1' : '0');
        expect(slot.getAttribute('aria-hidden')).toBe(index === visibleIndex ? 'false' : 'true');
      });
    }
  });

  it.each([4, 10])(
    '%i 人でも全 performer に 0 超 1 未満の等比 scale を transform として反映する',
    (count) => {
      const performers = Array.from({ length: count }, (_, index) =>
        createPerformer({
          id: `p-${index}`,
          role: index % 2 === 0 ? 'runner' : 'commentator',
        }),
      );
      const game = createGame({ id: 'current', performers });
      render(<SingleScreen {...fixture({ game })} />);

      const positions = screen.getAllByTestId(/single-performer-p-\d+-position/);
      expect(positions).toHaveLength(count);
      expect(
        positions.every((position) => {
          const scale = Number(position.getAttribute('data-grid-scale'));
          const transformedCard = position.firstElementChild;
          return (
            scale > 0 &&
            scale < 1 &&
            transformedCard instanceof HTMLElement &&
            transformedCard.style.transform.startsWith('scale(') &&
            Math.abs(Number(transformedCard.style.transform.slice(6, -1)) - scale) < 1e-5
          );
        }),
      ).toBe(true);
      expect(
        screen
          .getByTestId('single-performer-p-1')
          .querySelector('rect[stroke-dasharray]'),
      ).toBeNull();
    },
  );

  it('ゲーム ID 切替時のみ出演者コンテナを remount して 0.4s/0.15s animation を再生する', () => {
    const game = createGame({ ...baseGame(), performers: [
      createPerformer({ id: 'runner', role: 'runner' }),
      createPerformer({ id: 'second', role: 'commentator' }),
    ] });
    const first = fixture({ game });
    const { rerender } = render(<SingleScreen {...first} />);
    const before = screen.getByTestId('single-performers');
    const firstPosition = screen.getByTestId('single-performer-runner-position');

    expect(firstPosition.style.animationName).toBe('performer-card-in');
    expect(firstPosition.style.animationDuration).toBe('0.4s');
    expect(firstPosition.style.animationTimingFunction).toBe('ease-out');
    expect(firstPosition.style.animationFillMode).toBe('both');
    expect(firstPosition.style.animationDelay).toBe('0s');
    expect(screen.getByTestId('single-performer-second-position').style.animationDelay).toBe('0.15s');
    rerender(<SingleScreen {...fixture({ now: new Date('2026-11-14T03:35:00.000Z') })} />);
    expect(screen.getByTestId('single-performers')).toBe(before);

    const changed = createGame({ ...baseGame(), id: 'changed' });
    rerender(<SingleScreen {...fixture({ game: changed })} />);
    expect(screen.getByTestId('single-performers')).not.toBe(before);
  });

  it('現在ゲームの経過時間と予定タイムを hh:mm:ss で表示する', () => {
    render(
      <SingleScreen
        {...fixture({
          game: createGame({ id: 'current', estimateSeconds: 45_296 }),
          timerDisplay: createTimer({ elapsedSeconds: 3_723 }),
        })}
      />,
    );

    expect(screen.getByTestId('single-timer').textContent).toBe('01:02:03');
    expect(screen.getByTestId('single-estimate').textContent).toBe(
      '予定タイム 12:34:56',
    );
  });

  it('current を closing より優先し、Next は current 後の最初の scheduled を表示する', () => {
    const closing = createGame({ id: 'closing', title: '終了処理中' });
    const wrongNext = createGame({ id: 'wrong-next', title: '前枠の次' });
    const current = createGame({ id: 'current', title: '現在枠' });
    const next = createGame({ id: 'next', title: '現在枠の次' });
    const liveSchedule: LiveScheduleDTO = {
      entries: [
        createEntry({ gameId: closing.id, status: 'closing' }),
        createEntry({ gameId: wrongNext.id, status: 'scheduled' }),
        createEntry({ gameId: current.id, status: 'current' }),
        createEntry({ gameId: next.id, status: 'scheduled' }),
      ],
    };

    render(
      <SingleScreen
        {...fixture()}
        liveSchedule={liveSchedule}
        gameCatalog={{ games: [closing, wrongNext, current, next] }}
      />,
    );

    expect(screen.getByTestId('single-game-title').textContent).toBe('現在枠');
    expect(screen.getByTestId('single-info-bar-next').textContent).toBe(
      'Next: 現在枠の次',
    );
  });

  it('後続予定が無い current の Next にエンディングを表示する', () => {
    const current = createGame({ id: 'current', title: '最終ゲーム' });
    render(
      <SingleScreen
        {...fixture()}
        liveSchedule={{ entries: [createEntry({ gameId: current.id, status: 'current' })] }}
        gameCatalog={{ games: [current] }}
      />,
    );
    expect(screen.getByTestId('single-info-bar-next').textContent).toBe('Next: エンディング');
  });

  it('Next のゲームが catalog に無ければ Next 枠を表示しない', () => {
    const current = createGame({ id: 'current' });
    const liveSchedule: LiveScheduleDTO = {
      entries: [
        createEntry({ gameId: current.id, status: 'current' }),
        createEntry({ gameId: 'missing', status: 'scheduled' }),
      ],
    };

    render(
      <SingleScreen
        {...fixture()}
        liveSchedule={liveSchedule}
        gameCatalog={{ games: [current] }}
      />,
    );

    expect(screen.queryByTestId('single-info-bar-next')).toBeNull();
    expect(screen.queryByTestId('single-info-bar-next-divider')).toBeNull();
  });

  it('日時、タイマー状態、空データを安全に描画する', () => {
    render(
      <SingleScreen
        liveSchedule={undefined}
        gameCatalog={undefined}
        timerDisplay={undefined}
        infoBarSettings={undefined}
        layoutDisplaySettings={{ showDate: true }}
        performerAccountDisplay={undefined}
        now={new Date('2026-11-14T03:34:00.000Z')}
        aspectRatio="16:9"
      />,
    );

    expect(screen.getByTestId('single-clock').textContent).toBe('2026/11/14 12:34');
    expect(screen.getByTestId('single-timer').textContent).toBe('00:00:00');
    expect(screen.getByTestId('single-timer').style.color).toBe('rgb(107, 114, 128)');
  });

  it.each(TIMER_COLOR_CASES)(
    'タイマー status=%s の色を保持する',
    (status, expectedColor) => {
    render(
      <SingleScreen
          {...fixture({ timerDisplay: createTimer({ status }) })}
      />,
    );

    expect(screen.getByTestId('single-timer').style.color).toBe(
        hexToRgb(expectedColor),
    );
    },
  );

  it('情報バーは重複した parallel item を別 DOM として残す', () => {
    const infoBarSettings: DeepReadonly<InfoBarSettingsDTO> = {
      displayMode: 'parallel',
      items: ['同じお知らせ', '同じお知らせ'],
    };
    render(<SingleScreen {...fixture({ infoBarSettings })} />);

    expect(screen.getByTestId('single-info-bar-item-0')).toBeTruthy();
    expect(screen.getByTestId('single-info-bar-item-1')).toBeTruthy();
  });

  it('情報バーは rotation の該当1件だけを見せ、他はクロスフェード用に隠して重ねる。空配列も安全に描画する', () => {
    render(
      <SingleScreen
        {...fixture({
          infoBarSettings: {
            displayMode: 'rotation',
            rotationIntervalSeconds: 5,
            items: ['A', 'B', 'C'],
          },
          now: new Date(12_000),
        })}
      />,
    );
    const visible = screen.getByTestId('single-info-bar-item-2');
    expect(visible.textContent).toBe('C');
    expect(visible.getAttribute('aria-hidden')).toBe('false');
    expect(visible.style.opacity).toBe('1');
    expect(visible.style.transition).toContain('opacity');
    for (const index of [0, 1]) {
      const hidden = screen.getByTestId(`single-info-bar-item-${index}`);
      expect(hidden.getAttribute('aria-hidden')).toBe('true');
      expect(hidden.style.opacity).toBe('0');
    }

    cleanup();
    render(
      <SingleScreen
        {...fixture({
          infoBarSettings: { displayMode: 'parallel', items: [] },
        })}
      />,
    );
    expect(screen.getByTestId('single-info-bar-notice').textContent).toBe('');
  });

  it('時計は showDate の off/on と設定未取得時の既定 on を表示へ反映する', () => {
    const now = new Date('2026-11-14T03:34:56.000Z');
    render(<SingleScreen {...fixture({ now, showDate: false })} />);
    expect(screen.getByTestId('single-clock').textContent).toBe('12:34');

    cleanup();
    render(<SingleScreen {...fixture({ now, showDate: true })} />);
    expect(screen.getByTestId('single-clock').textContent).toBe(
      '2026/11/14 12:34',
    );

    cleanup();
    render(
      <SingleScreen
        {...fixture({ now })}
        layoutDisplaySettings={undefined}
      />,
    );
    expect(screen.getByTestId('single-clock').textContent).toBe(
      '2026/11/14 12:34',
    );
  });
});
