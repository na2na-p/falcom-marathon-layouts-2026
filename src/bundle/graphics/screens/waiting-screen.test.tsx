
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

import type { BgmBarFrameOnlyDTO } from '@/application/bgm-overlay-frame-contract';
import type { BgmStatusDTO } from '@/application/bgm-playback-read-contract';
import type { BgmTrackReasonsDTO } from '@/application/bgm-track-reason-read-contract';
import type { GraphicsAssetsDTO, QrCodesDTO } from '@/application/graphics-display-settings-read-contract';
import {
  WaitingScreen,
} from '@/bundle/graphics/screens/waiting-screen';
import type { GameDTO } from '@/domain/game/game';
import type { InfoBarSettingsDTO } from '@/domain/infobar/info-bar-settings';
import type { PerformerDTO } from '@/domain/performer/performer';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';

type WaitingScreenProps =
  Parameters<typeof WaitingScreen>[0];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

vi.stubEnv('TZ', 'Asia/Tokyo');
afterAll(() => {
  vi.unstubAllEnvs();
});

const createPerformer = (
  overrides: Partial<PerformerDTO> & { readonly id: string },
): PerformerDTO => ({
  id: overrides.id,
  displayName: overrides.displayName ?? `runner-${overrides.id}`,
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
  title: overrides.title ?? `タイトル ${overrides.id}`,
  estimateSeconds: overrides.estimateSeconds ?? 1800,
  defaultPrepSeconds: overrides.defaultPrepSeconds ?? 300,
  performers:
    overrides.performers ?? [createPerformer({ id: `runner-${overrides.id}` })],
  ...(overrides.category === undefined ? {} : { category: overrides.category }),
  ...(overrides.platform === undefined ? {} : { platform: overrides.platform }),
});

const createEntry = (
  overrides: Partial<ProgressEntryDTO> & { readonly gameId: string },
): ProgressEntryDTO => ({
  gameId: overrides.gameId,
  status: overrides.status ?? 'scheduled',
  ...(overrides.scheduledStartTime === undefined
    ? {}
    : { scheduledStartTime: overrides.scheduledStartTime }),
  ...(overrides.overrideScheduledTime === undefined
    ? {}
    : { overrideScheduledTime: overrides.overrideScheduledTime }),
});

const createBgmStatus = (
  overrides: Partial<BgmStatusDTO> = {},
): BgmStatusDTO => ({
  configured: true,
  connected: true,
  playbackState: 'playing',
  nowPlaying: {
    trackUri: 'spotify:track:fixture',
    trackName: '流れているBGMの情報',
    albumName: 'テストアルバム',
    artistNames: ['Falcom Test Band'],
  },
  volumePercent: 50,
  streamPort: 9300,
  ...overrides,
});

const graphicsAssets = (bgmIconUrl: string): GraphicsAssetsDTO => ({
  bgmIconUrl,
});

const defaultNow = new Date(2026, 5, 21, 12, 34, 0);

const buildProps = (
  overrides: Partial<WaitingScreenProps> = {},
): WaitingScreenProps => {
  const games = [
    createGame({
      id: 'g1',
      title: '次のゲームタイトル',
      category: 'カテゴリー',
      performers: [
        createPerformer({ id: 'r1', displayName: '走者名', role: 'runner' }),
      ],
    }),
    createGame({ id: 'g2', title: 'この後のゲームタイトル', category: 'カテゴリー' }),
    createGame({ id: 'g3', title: 'この後のゲームタイトル2', category: 'カテゴリー' }),
    createGame({ id: 'g4', title: 'この後のゲームタイトル3', category: 'カテゴリー' }),
    createGame({ id: 'g5', title: 'この後のゲームタイトル4', category: 'カテゴリー' }),
  ];
  return {
    waitingScheduleView: {
      upcomingEntries: [
        createEntry({ gameId: 'g1', scheduledStartTime: '2026-06-21T12:00:00' }),
        createEntry({ gameId: 'g2', scheduledStartTime: '2026-06-21T12:34:00' }),
        createEntry({ gameId: 'g3', scheduledStartTime: '2026-06-21T12:34:00' }),
        createEntry({ gameId: 'g4', scheduledStartTime: '2026-06-21T12:34:00' }),
        createEntry({ gameId: 'g5', scheduledStartTime: '2026-06-21T12:34:00' }),
      ],
      lastEntry: null,
    },
    gameCatalog: { games },
    layoutDisplaySettings: { showDate: true },
    infoBarSettings: undefined,
    qrCodes: undefined,
    bgmStatus: undefined,
    bgmBarFrameOnly: undefined,
    bgmTrackReasons: undefined,
    scheduleEnding: undefined,
    now: defaultNow,
    ...overrides,
  };
};

const rendered = (
  overrides: Partial<WaitingScreenProps> = {},
): ReturnType<typeof render> => render(<WaitingScreen {...buildProps(overrides)} />);

describe('WaitingScreen', () => {
  it('再生中の曲に理由があれば選曲理由を表示する', () => {
    const bgmTrackReasons: BgmTrackReasonsDTO = {
      entries: [{ trackUri: 'spotify:track:fixture', reason: '思い出の曲' }],
    };
    rendered({ bgmStatus: createBgmStatus(), bgmTrackReasons });
    expect(screen.getByTestId('waiting-bgm-track-reason-text').textContent).toBe('思い出の曲');
  });

  it('選曲理由の表示条件を満たさない場合はカードを表示しない', () => {
    rendered({
      bgmStatus: createBgmStatus({ playbackState: 'paused' }),
      bgmTrackReasons: { entries: [{ trackUri: 'spotify:track:fixture', reason: '理由' }] },
    });
    expect(screen.queryByTestId('waiting-bgm-track-reason')).toBeNull();
  });

  it('射影されたエンディング予定時刻を表示する', () => {
    rendered({
      waitingScheduleView: {
        upcomingEntries: [createEntry({ gameId: 'g1' })],
        lastEntry: { gameId: 'g2', startTime: '2026-06-21T11:00:00.000Z' },
        endingStartTime: '2026-06-21T12:10:00.000Z',
      },
      gameCatalog: { games: [
        createGame({ id: 'g1', estimateSeconds: 7200 }),
        createGame({ id: 'g2', estimateSeconds: 3600 }),
      ] },
      scheduleEnding: { title: '閉会', prepTimeSeconds: 600, estimateSeconds: 600, scheduledTime: undefined },
    });
    expect(screen.getByTestId('upcoming-time-ending').textContent).toBe('21:10 ~');
    expect(screen.getByTestId('upcoming-title-ending').textContent).toBe('閉会');
  });

  it('エンディング行がなくても射影された予定時刻を表示する', () => {
    rendered({
      waitingScheduleView: {
        upcomingEntries: [createEntry({ gameId: 'g1' })],
        lastEntry: { gameId: 'g1', startTime: '2026-06-21T11:00:00.000Z' },
        endingStartTime: '2026-06-21T12:00:00.000Z',
      },
      gameCatalog: { games: [createGame({ id: 'g1', estimateSeconds: 3600 })] },
      scheduleEnding: null,
    });
    expect(screen.getByTestId('upcoming-time-ending').textContent).toBe('21:00 ~');
  });

  it('予定が尽きるとシートのエンディング名と予定時刻をヒーローに表示する', () => {
    rendered({
      waitingScheduleView: {
        upcomingEntries: [],
        lastEntry: { gameId: 'g1', startTime: '2026-06-21T11:00:00.000Z' },
        endingStartTime: '2026-06-21T12:10:00.000Z',
      },
      gameCatalog: { games: [createGame({ id: 'g1', estimateSeconds: 3600 })] },
      scheduleEnding: { title: '閉会', prepTimeSeconds: 600, estimateSeconds: 600, scheduledTime: undefined },
    });
    expect(screen.getByTestId('empty-notice-text').textContent).toBe('閉会');
    expect(screen.getByTestId('empty-notice-time').textContent).toBe('21:10 ~');
    expect(screen.queryByTestId('empty-notice-divider')).not.toBeNull();
  });

  it('エンディングの時刻を算出できないときはタイトルだけを表示する', () => {
    rendered({
      waitingScheduleView: { upcomingEntries: [], lastEntry: null },
      scheduleEnding: { title: '閉会', prepTimeSeconds: 600, estimateSeconds: 600, scheduledTime: undefined },
    });
    expect(screen.getByTestId('empty-notice-text').textContent).toBe('閉会');
    expect(screen.queryByTestId('empty-notice-time')).toBeNull();
    expect(screen.queryByTestId('empty-notice-divider')).toBeNull();
  });

  it('ヒーローの区切り線はオレンジになる', () => {
    rendered();
    const divider = screen.getByTestId('next-game-divider');
    expect(divider.style.background).toBe('rgb(255, 145, 77)');
  });

  it('カテゴリと走者を デザインの書式で表示する', () => {
    rendered();
    expect(screen.getByTestId('next-game-category').textContent).toBe(
      'カテゴリー　Runner:走者名',
    );
  });

  it('カテゴリ未設定でも余計な区切りを残さない', () => {
    rendered({
      gameCatalog: {
        games: [
          createGame({
            id: 'g1',
            title: 'タイトル',
            performers: [createPerformer({ id: 'r1', displayName: '走者' })],
          }),
        ],
      },
    });
    expect(screen.getByTestId('next-game-category').textContent).toBe('Runner:走者');
  });

  it('走者未設定でもカテゴリを表示する', () => {
    rendered({
      gameCatalog: {
        games: [
          createGame({
            id: 'g1',
            title: 'タイトル',
            category: 'Any%',
            performers: [],
          }),
        ],
      },
    });
    expect(screen.getByTestId('next-game-category').textContent).toBe('Any%');
  });

  it('ヒーローには開始予定時刻を重ねない', () => {
    rendered();
    expect(screen.queryByTestId('next-game-start')).toBeNull();
  });

  it('射影の先頭を次のゲームにし、後続も受け取った順序で表示する', () => {
    rendered({
      waitingScheduleView: {
        upcomingEntries: [
          createEntry({ gameId: 'g3', status: 'current' }),
          createEntry({ gameId: 'g1' }),
          createEntry({ gameId: 'g2' }),
        ],
        lastEntry: null,
      },
    });
    expect(screen.getByTestId('next-game-title').textContent).toBe('この後のゲームタイトル2');
    expect(screen.getByTestId('upcoming-list').textContent).toMatch(
      /次のゲームタイトル.*この後のゲームタイトル/s,
    );
  });

  it('catalog にない予定も空表示で安全に描画する', () => {
    rendered({
      waitingScheduleView: {
        upcomingEntries: [createEntry({ gameId: 'missing' })],
        lastEntry: null,
      },
      gameCatalog: { games: [] },
    });
    expect(screen.getByTestId('next-game-title').textContent).toBe('');
  });

  it('次のゲームの後に予定を3件だけ順序を保って表示する', () => {
    rendered();
    expect(screen.getAllByTestId(/^upcoming-item-/).map((node) => node.getAttribute('data-testid')))
      .toEqual(['upcoming-item-g2', 'upcoming-item-g3', 'upcoming-item-g4']);
  });

  it('上書きされた予定開始時刻を優先する', () => {
    rendered({
      waitingScheduleView: {
        upcomingEntries: [
          createEntry({ gameId: 'g1' }),
          createEntry({
            gameId: 'g2',
            scheduledStartTime: '2026-06-21T12:34:00',
            overrideScheduledTime: '2026-06-21T13:45:00',
          }),
        ],
        lastEntry: null,
      },
    });
    expect(screen.getByTestId('upcoming-time-g2').textContent).toBe('13:45 ~');
  });

  it('後続予定の区切り線はオレンジである', () => {
    rendered();
    expect(screen.getByTestId('upcoming-divider-g2').style.background).toBe(
      'rgb(255, 145, 77)',
    );
  });

  it('後続予定はタイトルとカテゴリ・走者を表示する', () => {
    rendered();
    expect(screen.getByTestId('upcoming-title-g2').textContent).toBe('この後のゲームタイトル');
    expect(screen.getByTestId('upcoming-category-g2').textContent).toBe('カテゴリー　Runner:runner-runner-g2');
  });

  it('長いヒーロータイトルは最大2行で枠内に収める', () => {
    rendered({
      gameCatalog: {
        games: [
          createGame({
            id: 'g1',
            title: '英雄伝説 軌跡シリーズのとても長いゲームタイトルを二行以内に収めるための検証文字列',
          }),
        ],
      },
    });
    const title = screen.getByTestId('next-game-title');
    expect(title.style.overflowX).toBe('hidden');
    expect(title.style.overflowY).toBe('hidden');
    const content = title.firstElementChild;
    expect(content).toBeInstanceOf(HTMLElement);
    if (!(content instanceof HTMLElement)) {
      throw new Error('タイトルのクランプ要素が見つかりません');
    }
    expect(content.style.webkitLineClamp).toBe('2');
  });

  it.each([
    ['予定が無い', { upcomingEntries: [], lastEntry: null }],
    ['予定の射影が未取得', undefined],
  ] as const)('%sときはヒーローにエンディングを表示する', (_label, waitingScheduleView) => {
    rendered({ waitingScheduleView, gameCatalog: { games: [] } });
    expect(screen.getByTestId('empty-notice-text').textContent).toBe('エンディング');
  });

  it('最後の予定の後に時刻なしのエンディングを表示する', () => {
    rendered({
      waitingScheduleView: {
        upcomingEntries: [createEntry({ gameId: 'g1', scheduledStartTime: '2026-06-21T19:28:00' })],
        lastEntry: null,
      },
      gameCatalog: { games: [createGame({ id: 'g1', estimateSeconds: 7200, defaultPrepSeconds: 600 })] },
    });
    expect(screen.getByTestId('upcoming-title-ending').textContent).toBe('エンディング');
    expect(screen.getByTestId('upcoming-time-ending').textContent).toBe('');
    expect(screen.getByTestId('upcoming-category-ending').textContent).toBe('');
  });

  it('実ゲームが4件以上あればエンディングを表示枠に追加しない', () => {
    rendered();
    expect(screen.queryByTestId('upcoming-title-ending')).toBeNull();
  });

  it('日付表示をオフにすると時計は時刻だけを表示する', () => {
    rendered({ layoutDisplaySettings: { showDate: false } });
    expect(screen.getByTestId('design-clock').textContent).toBe('12:34');
  });

  it('日付表示をオンにすると時計に日付を表示する', () => {
    rendered({ layoutDisplaySettings: { showDate: true } });
    expect(screen.getByTestId('design-clock').textContent).toBe('2026/06/21 12:34');
  });

  it('表示設定が未取得なら時計は日付ありを既定にする', () => {
    rendered({ layoutDisplaySettings: undefined });
    expect(screen.getByTestId('design-clock').textContent).toContain('2026/06/21');
  });

  it('イベントロゴ URL が未設定なら中立 fallback を DIV の role=img で描画する', () => {
    rendered();
    const logo = screen.getByTestId('waiting-event-logo');
    expect(logo.tagName).toBe('DIV');
    expect(logo.getAttribute('role')).toBe('img');
  });

  it('設定済みのイベントロゴは IMG として指定した src を描画する', () => {
    rendered({
      graphicsAssets: { eventLogoUrl: 'https://cdn.example.test/event-logo.png' },
    });
    const logo = screen.getByTestId('waiting-event-logo');
    expect(logo.tagName).toBe('IMG');
    expect(logo.getAttribute('src')).toBe('https://cdn.example.test/event-logo.png');
  });

  it('お知らせは parallel 設定の全項目を表示する', () => {
    const infoBarSettings: InfoBarSettingsDTO = {
      displayMode: 'parallel',
      items: ['お知らせ1', 'お知らせ2'],
    };
    rendered({ infoBarSettings });
    expect(screen.getByTestId('design-info-bar').textContent).toContain('お知らせ1');
    expect(screen.getByTestId('design-info-bar').textContent).toContain('お知らせ2');
  });

  it('お知らせは rotation 設定と now に従って切り替える', () => {
    const infoBarSettings: InfoBarSettingsDTO = {
      displayMode: 'rotation',
      items: ['一件目', '二件目'],
      rotationIntervalSeconds: 10,
    };
    const { rerender } = rendered({ infoBarSettings, now: new Date(0) });
    expect(screen.getByTestId('design-info-bar-item-0').style.opacity).toBe('1');
    expect(screen.getByTestId('design-info-bar-item-1').style.opacity).toBe('0');
    rerender(<WaitingScreen {...buildProps({ infoBarSettings, now: new Date(10_000) })} />);
    expect(screen.getByTestId('design-info-bar-item-0').style.opacity).toBe('0');
    expect(screen.getByTestId('design-info-bar-item-1').style.opacity).toBe('1');
  });

  it('待機画面のお知らせに Next 表示を足さない', () => {
    rendered({
      infoBarSettings: { displayMode: 'parallel', items: ['ここにおしらせを流す'] },
    });
    expect(screen.getByTestId('design-info-bar').textContent).not.toContain('Next:');
  });

  it('QRパネルはシアンの fill を持つ', () => {
    rendered({ qrCodes: { left: 'https://example.com/left', right: 'https://example.com/right' } });
    const panel = screen.getByTestId('waiting-qr-panel');
    expect(panel.querySelector('rect[fill]')?.getAttribute('fill')).toBe('#73cdd1');
  });

  it('2件のQRは重ねて描き、時刻に応じて1件だけを見せる', () => {
    rendered({ qrCodes: { left: 'https://example.com/left', right: 'https://example.com/right' }, now: new Date(0) });
    const left = screen.getByTestId('waiting-qr-left');
    const right = screen.getByTestId('waiting-qr-right');
    expect(left.getAttribute('aria-hidden')).toBe('true');
    expect(left.style.opacity).toBe('0');
    expect(right.getAttribute('aria-hidden')).toBe('false');
    expect(right.style.opacity).toBe('1');
    expect(right.style.transition).toContain('opacity');
  });

  it('2件のQRは30秒境界で交互に切り替わる', () => {
    const qrCodes: QrCodesDTO = {
      left: 'https://example.com/left',
      right: 'https://example.com/right',
    };
    const { rerender } = rendered({ qrCodes, now: new Date(0) });
    expect(screen.getByTestId('waiting-qr-right').style.opacity).toBe('1');
    rerender(<WaitingScreen {...buildProps({ qrCodes, now: new Date(29_999) })} />);
    expect(screen.getByTestId('waiting-qr-right').style.opacity).toBe('1');
    expect(screen.getByTestId('waiting-qr-left').style.opacity).toBe('0');
    rerender(<WaitingScreen {...buildProps({ qrCodes, now: new Date(30_000) })} />);
    expect(screen.getByTestId('waiting-qr-left').style.opacity).toBe('1');
    expect(screen.getByTestId('waiting-qr-label-left').textContent).toBe('イベント告知用Xはこちら');
    expect(screen.getByTestId('waiting-qr-right').style.opacity).toBe('0');
  });

  it('QRフレームは追加の黒枠を持たない白色の枠である', () => {
    rendered({ qrCodes: { left: 'https://example.com/left', right: '' } });
    const frame = screen.getByTestId('waiting-qr-frame-left');
    expect(frame.style.background).toBe('rgb(255, 255, 255)');
    expect(frame.style.border).toBe('');
  });

  it('QRフレームの白背景は角が丸い', () => {
    rendered({ qrCodes: { left: 'https://example.com/left', right: '' } });
    expect(screen.getByTestId('waiting-qr-frame-left').style.borderRadius).not.toBe('');
  });

  it('QRコードには読取り余白を残す', () => {
    rendered({ qrCodes: { left: 'https://example.com/left', right: '' } });
    const frame = screen.getByTestId('waiting-qr-frame-left');
    const svg = frame.querySelector('svg');
    const size = Number(svg?.getAttribute('width'));
    const frameSize = Number.parseFloat(frame.style.width);
    const firstModule = svg?.querySelector('rect');
    const moduleSize = Number(firstModule?.getAttribute('width'));
    expect((frameSize - size) / 2).toBeGreaterThanOrEqual(moduleSize * 4 - 0.001);
  });

  it('左QRのみのときは右QRを表示しない', () => {
    rendered({ qrCodes: { left: 'https://example.com/left', right: '' } });
    expect(screen.queryByTestId('waiting-qr-right')).toBeNull();
  });

  it('右QRのみのときは左QRを表示しない', () => {
    rendered({ qrCodes: { left: '', right: 'https://example.com/right' } });
    expect(screen.queryByTestId('waiting-qr-left')).toBeNull();
  });

  it('QRが未設定ならパネル全体を表示しない', () => {
    rendered({ qrCodes: { left: '', right: '' } });
    expect(screen.queryByTestId('waiting-qr-panel')).toBeNull();
  });

  it('QR生成エラーでも白いフレームを保ち例外を投げない', () => {
    rendered({ qrCodes: { left: `https://example.com/${'x'.repeat(5000)}`, right: '' } });
    const frame = screen.getByTestId('waiting-qr-frame-left');
    expect(frame.getAttribute('data-qr-rendered')).toBe('false');
    expect(frame.querySelector('svg')).toBeNull();
  });

  it('再生中のBGMバーはシアンの fill を持つ', () => {
    rendered({ bgmStatus: createBgmStatus() });
    const bar = screen.getByTestId('waiting-bgm-bar');
    expect(bar.querySelector('rect[fill]')?.getAttribute('fill')).toBe('#73cdd1');
  });

  it('BGMアイコン URL が未設定なら中立 fallback を svg で描画する', () => {
    rendered({ bgmStatus: createBgmStatus() });
    const icon = screen.getByTestId('waiting-bgm-icon');
    expect(icon.tagName).toBe('svg');
  });

  it('BGMアイコンは読み込み失敗後も URL の A→B→A 切替ごとに新規試行する', () => {
    const status = createBgmStatus();
    const { rerender } = rendered({
      bgmStatus: status,
      graphicsAssets: graphicsAssets('https://cdn.example.test/a-bgm.png'),
    });
    const firstAttempt = screen.getByTestId('waiting-bgm-icon');
    expect(firstAttempt.tagName).toBe('IMG');
    expect(firstAttempt.getAttribute('src')).toBe('https://cdn.example.test/a-bgm.png');

    fireEvent.error(firstAttempt);
    expect(screen.getByTestId('waiting-bgm-icon').tagName).toBe('svg');

    rerender(
      <WaitingScreen
        {...buildProps({
          bgmStatus: status,
          graphicsAssets: graphicsAssets('https://cdn.example.test/b-bgm.png'),
        })}
      />,
    );
    const secondAttempt = screen.getByTestId('waiting-bgm-icon');
    expect(secondAttempt.tagName).toBe('IMG');
    expect(secondAttempt.getAttribute('src')).toBe('https://cdn.example.test/b-bgm.png');
    fireEvent.error(secondAttempt);
    expect(screen.getByTestId('waiting-bgm-icon').tagName).toBe('svg');

    rerender(
      <WaitingScreen
        {...buildProps({
          bgmStatus: status,
          graphicsAssets: graphicsAssets('https://cdn.example.test/a-bgm.png'),
        })}
      />,
    );
    const retry = screen.getByTestId('waiting-bgm-icon');
    expect(retry.tagName).toBe('IMG');
    expect(retry.getAttribute('src')).toBe('https://cdn.example.test/a-bgm.png');
    expect(retry).not.toBe(firstAttempt);
  });

  it('BGMは曲名とアルバム名を表示する', () => {
    rendered({ bgmStatus: createBgmStatus() });
    expect(screen.getByTestId('waiting-bgm-text').textContent).toContain(
      '流れているBGMの情報 / テストアルバム',
    );
  });

  it.each(['Falcom Sound Team', 'FALCOM Sound Team', 'falcom sound team'])(
    'Falcomの権利表記は大文字小文字を区別せず付ける（%s）', (artistName) => {
      rendered({ bgmStatus: createBgmStatus({ nowPlaying: {
        trackUri: 'spotify:track:fixture', trackName: '曲', albumName: 'アルバム', artistNames: [artistName],
      } }) });
      expect(screen.getByTestId('waiting-bgm-text').textContent).toContain('Copyright');
    },
  );

  it('Falcom以外の権利表記は付けない', () => {
    rendered({ bgmStatus: createBgmStatus({ nowPlaying: {
      trackUri: 'spotify:track:fixture', trackName: '曲', albumName: 'アルバム', artistNames: ['別のアーティスト'],
    } }) });
    expect(screen.getByTestId('waiting-bgm-text').textContent).toBe('曲 / アルバム');
  });

  it('pausedのBGMは表示しない', () => {
    rendered({ bgmStatus: createBgmStatus({ playbackState: 'paused' }) });
    expect(screen.queryByTestId('waiting-bgm-bar')).toBeNull();
  });

  it('stoppedのBGMは表示しない', () => {
    rendered({ bgmStatus: createBgmStatus({ playbackState: 'stopped' }) });
    expect(screen.queryByTestId('waiting-bgm-bar')).toBeNull();
  });

  it('BGM状態が未取得なら表示しない', () => {
    rendered({ bgmStatus: undefined });
    expect(screen.queryByTestId('waiting-bgm-bar')).toBeNull();
  });

  it('再生中でも曲情報が無ければ表示しない', () => {
    rendered({ bgmStatus: createBgmStatus({ nowPlaying: null }) });
    expect(screen.queryByTestId('waiting-bgm-bar')).toBeNull();
  });

  it('frameOnlyは再生情報より優先しテキストなしの枠を表示する', () => {
    const bgmBarFrameOnly: BgmBarFrameOnlyDTO = { enabled: true };
    rendered({
      bgmStatus: createBgmStatus(),
      bgmBarFrameOnly,
    });
    screen.getByTestId('waiting-bgm-bar-frame-only');
    expect(screen.queryByTestId('waiting-bgm-text')).toBeNull();
  });

  it('frameOnlyはBGM状態が未取得でも枠を表示し通常テキストを出さない', () => {
    rendered({
      bgmStatus: undefined,
      bgmBarFrameOnly: { enabled: true },
    });
    expect(screen.getByTestId('waiting-bgm-bar-frame-only')).toBeTruthy();
    expect(screen.queryByTestId('waiting-bgm-bar')).toBeNull();
    expect(screen.queryByTestId('waiting-bgm-text')).toBeNull();
  });

  it('frameOnlyはBGMが停止中でも枠を表示し通常テキストを出さない', () => {
    rendered({
      bgmStatus: createBgmStatus({ playbackState: 'stopped' }),
      bgmBarFrameOnly: { enabled: true },
    });
    expect(screen.getByTestId('waiting-bgm-bar-frame-only')).toBeTruthy();
    expect(screen.queryByTestId('waiting-bgm-bar')).toBeNull();
    expect(screen.queryByTestId('waiting-bgm-text')).toBeNull();
  });

  it('収まるBGM表記は中央で静止表示する', () => {
    rendered({ bgmStatus: createBgmStatus() });
    const content = screen.getByTestId('waiting-bgm-content');
    expect(content.getAttribute('data-scrolling')).toBe('false');
    expect(content.style.justifyContent).toBe('center');
    expect(screen.queryByTestId('waiting-bgm-marquee')).toBeNull();
  });

  it('幅を超えるBGM表記だけを横スクロールしkeyframesを使う', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1400);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
    rendered({ bgmStatus: createBgmStatus() });
    await waitFor(() => {
      expect(screen.getByTestId('waiting-bgm-content').getAttribute('data-scrolling')).toBe(
        'true',
      );
    });
    expect(screen.getByTestId('waiting-bgm-marquee').style.animation).toContain(
      'waiting-bgm-marquee',
    );
    expect(screen.getByTestId('waiting-bgm-keyframes').textContent).toContain(
      '@keyframes waiting-bgm-marquee',
    );
  });
});
