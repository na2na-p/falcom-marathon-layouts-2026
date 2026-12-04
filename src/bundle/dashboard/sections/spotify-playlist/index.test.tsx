
import type { RenderResult } from '@testing-library/react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { BgmTrackReasonsDTO } from '@/application/bgm-track-reason-read-contract';
import { spotifyBeginAuthMessage } from '@/application/spotify-authorization-contract';
import type { SpotifyLinkDTO } from '@/application/spotify-link-read-contract';
import type { SpotifyTrackDTO, SpotifyPlaylistViewDTO } from '@/application/spotify-playlist-contract';
import {
  spotifyCommitPlaylistMessage,
  spotifySearchTracksMessage,
  spotifyFetchPlaylistMessage,
} from '@/application/spotify-playlist-contract';
import { createNodecgSendMessage } from '@/bundle/dashboard/lib/nodecg-send-message';
import { SpotifyPlaylistSection } from '@/bundle/dashboard/sections/spotify-playlist';
import type { AppError } from '@/domain/shared/app-error';
import { appError, appErrorWithDetails } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';

afterEach(() => {
  cleanup();
});

const DAY_MS = 24 * 60 * 60 * 1000;

const uri = (suffix: string): string =>
  `spotify:track:000000000000000000000${suffix}`;

const track = (suffix: string, trackName: string): SpotifyTrackDTO => ({
  trackUri: uri(suffix),
  trackName,
  artistNames: ['架空楽団', '架空作曲家'],
  albumName: '架空アルバム',
});

const view: SpotifyPlaylistViewDTO = {
  name: 'テスト待機プレイリスト',
  snapshotId: 'snapshot-1',
  totalCount: 3,
  items: [
    track('1', 'テスト楽曲 甲'),
    track('2', 'テスト楽曲 乙'),
    track('3', 'テスト楽曲 丙'),
  ],
};

// 競合時に ack へ同梱される最新一覧(base のみ差し替わることを件数で見分けられるよう 4 曲にする)。
const latestView: SpotifyPlaylistViewDTO = {
  name: 'テスト待機プレイリスト',
  snapshotId: 'snapshot-9',
  totalCount: 4,
  items: [
    track('1', 'テスト楽曲 甲'),
    track('2', 'テスト楽曲 乙'),
    track('3', 'テスト楽曲 丙'),
    track('4', 'テスト楽曲 丁'),
  ],
};

const createLink = (overrides: Partial<SpotifyLinkDTO> = {}): SpotifyLinkDTO => ({
  configured: true,
  connected: true,
  authorizedAt: new Date(Date.now() - 30 * DAY_MS).toISOString(),
  expiresAt: new Date(Date.now() + 30 * DAY_MS).toISOString(),
  pendingAuth: false,
  lastError: '',
  ...overrides,
});

type PlaylistSend = (name: string, payload: unknown) => Promise<Result<unknown, AppError>>;

// Message 名ごとに ack を順番に返す送信 mock。要素を使い切ったら最後の要素を返し続ける。
const createSend = (
  acks: Readonly<Record<string, readonly Result<unknown, AppError>[]>>,
): ReturnType<typeof vi.fn<PlaylistSend>> => {
  const send = vi.fn<PlaylistSend>();
  send.mockImplementation((name: string) => {
    const queue = acks[name];
    if (queue === undefined || queue.length === 0) {
      return Promise.resolve(
        err(appError('INTERNAL', `テスト未設定の Message: ${name}`)),
      );
    }
    const called = send.mock.calls.filter((call) => call[0] === name).length;
    const result = queue[Math.min(called - 1, queue.length - 1)] ??
      err(appError('INTERNAL', '応答がありません'));
    return Promise.resolve(result);
  });
  return send;
};

const sectionElement = (
  send: ReturnType<typeof vi.fn<PlaylistSend>>,
  link: SpotifyLinkDTO | undefined = createLink(),
  nowPlayingTrackUri?: string,
  trackReasons: BgmTrackReasonsDTO = { entries: [] },
): ReactElement => (
  <SpotifyPlaylistSection
    sendMessage={createNodecgSendMessage((name, payload, reply) => {
      void send(name, payload).then((response) => { reply(null, response); });
    })}
    spotifyLink={link}
    nowPlayingTrackUri={nowPlayingTrackUri}
    trackReasons={trackReasons}
  />
);

const renderSection = (
  send: ReturnType<typeof vi.fn<PlaylistSend>>,
  link: SpotifyLinkDTO | undefined = createLink(),
  nowPlayingTrackUri?: string,
  trackReasons: BgmTrackReasonsDTO = { entries: [] },
): RenderResult => render(sectionElement(send, link, nowPlayingTrackUri, trackReasons));

// 一覧を読み込み済みの状態まで進める(編集系テストの共通前提)。
const loadPlaylist = async (): Promise<void> => {
  fireEvent.click(screen.getByTestId('playlist-load'));
  await screen.findByTestId('playlist-rows');
};

const fetchOk = createSend({
  [spotifyFetchPlaylistMessage.name]: [ok(view)],
});

describe('SpotifyPlaylistSection / 認可 UI', () => {
  it('未設定(configured:false)のときは管理担当への案内だけを出し一覧操作を出さない', () => {
    const send = createSend({});
    renderSection(send, createLink({ configured: false, connected: false }));
    expect(screen.getByTestId('spotify-unconfigured').textContent).toContain(
      '管理担当に設定を依頼',
    );
    expect(screen.queryByTestId('playlist-load')).toBeNull();
    expect(screen.queryByTestId('playlist-guard')).toBeNull();
  });

  it('未接続のときは接続ボタンを出し、押下で認可を開始して認可ページを開く', async () => {
    // 開けた場合の window を返す(ブロック時は null が返る=別テストで検証)。
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(window);
    onTestFinished(() => {
      openSpy.mockRestore();
    });
    const send = createSend({
      [spotifyBeginAuthMessage.name]: [
        ok({ authorizeUrl: 'https://accounts.example.test/authorize?state=x' }),
      ],
    });
    renderSection(send, createLink({ connected: false, expiresAt: '' }));

    const connect = screen.getByTestId('spotify-connect');
    expect(connect.textContent).toContain('Spotify と接続する');
    fireEvent.click(connect);

    await waitFor(() => {
      expect(send).toHaveBeenCalledWith(spotifyBeginAuthMessage.name, {
        origin: window.location.origin,
      });
    });
    await waitFor(() => {
      expect(openSpy.mock.calls[0]?.[0]).toBe(
        'https://accounts.example.test/authorize?state=x',
      );
    });
    // 開けたときは自力で開く導線を出さない。
    expect(screen.queryByTestId('spotify-authorize-link')).toBeNull();
  });

  it('ポップアップが開けなかったときは承認待ちの間だけ認可ページへのリンクを表示する', async () => {
    // ポップアップブロック時、window.open は null を返す。
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    onTestFinished(() => {
      openSpy.mockRestore();
    });
    const send = createSend({
      [spotifyBeginAuthMessage.name]: [
        ok({ authorizeUrl: 'https://accounts.example.test/authorize?state=y' }),
      ],
    });
    renderSection(
      send,
      createLink({ connected: false, pendingAuth: true, expiresAt: '' }),
    );

    fireEvent.click(screen.getByTestId('spotify-connect'));

    const link = await screen.findByTestId('spotify-authorize-link');
    expect(link.getAttribute('href')).toBe(
      'https://accounts.example.test/authorize?state=y',
    );
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(
      screen.getByTestId('spotify-authorize-fallback').textContent,
    ).toContain('自動で開けませんでした');
  });

  it('認可が完了したら認可ページのリンクと成功通知を消す', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    onTestFinished(() => {
      openSpy.mockRestore();
    });
    const send = createSend({
      [spotifyBeginAuthMessage.name]: [
        ok({ authorizeUrl: 'https://accounts.example.test/authorize?state=z' }),
      ],
    });
    const rendered = renderSection(
      send,
      createLink({ connected: false, pendingAuth: true, expiresAt: '' }),
    );

    fireEvent.click(screen.getByTestId('spotify-connect'));
    await screen.findByTestId('spotify-authorize-fallback');
    expect(screen.getByTestId('ack-banner-success').textContent).toContain(
      '認可ページを開きました',
    );

    rendered.rerender(sectionElement(send, createLink()));

    expect(screen.queryByTestId('spotify-authorize-fallback')).toBeNull();
    expect(screen.queryByTestId('ack-banner-success')).toBeNull();
  });

  it('承認待ちをキャンセルしたら認可ページのリンクと成功通知を消す', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    onTestFinished(() => {
      openSpy.mockRestore();
    });
    const send = createSend({
      [spotifyBeginAuthMessage.name]: [
        ok({ authorizeUrl: 'https://accounts.example.test/authorize?state=w' }),
      ],
    });
    renderSection(
      send,
      createLink({ connected: false, pendingAuth: true, expiresAt: '' }),
    );

    fireEvent.click(screen.getByTestId('spotify-connect'));
    await screen.findByTestId('spotify-authorize-fallback');

    fireEvent.click(screen.getByTestId('spotify-pending-cancel'));

    expect(screen.queryByTestId('spotify-authorize-fallback')).toBeNull();
    expect(screen.queryByTestId('ack-banner-success')).toBeNull();
  });

  it('認可の開始に失敗したら承認待ちでなくてもエラーを表示する', async () => {
    const send = createSend({
      [spotifyBeginAuthMessage.name]: [
        err(appError('EXTERNAL', '認可の開始に失敗しました')),
      ],
    });
    renderSection(send, createLink({ connected: false, expiresAt: '' }));

    fireEvent.click(screen.getByTestId('spotify-connect'));

    const banner = await screen.findByTestId('ack-banner-error');
    expect(banner.textContent).toContain('外部サービス');
  });

  it('承認待ちのときは承認待ちを表示し、キャンセルで表示だけを伏せる', () => {
    const send = createSend({});
    renderSection(send, createLink({ connected: false, pendingAuth: true, expiresAt: '' }));
    expect(screen.getByTestId('spotify-pending-auth').textContent).toContain(
      '承認待ち',
    );

    fireEvent.click(screen.getByTestId('spotify-pending-cancel'));
    expect(screen.queryByTestId('spotify-pending-auth')).toBeNull();
    expect(screen.getByTestId('spotify-connect').textContent).toContain(
      'Spotify と接続する',
    );
  });

  it('接続済みのときは認可の残り日数を表示する', () => {
    const send = createSend({});
    renderSection(send);
    expect(screen.getByTestId('spotify-connection').textContent).toContain(
      '残り 30 日',
    );
    expect(screen.queryByTestId('playlist-guard')).toBeNull();
    expect(screen.getByTestId('playlist-load').hasAttribute('disabled')).toBe(
      false,
    );
  });

  it('認可の期限が切れていたら一覧操作を無効化し再認可導線を出す', () => {
    const send = createSend({});
    renderSection(
      send,
      createLink({ expiresAt: new Date(Date.now() - DAY_MS).toISOString() }),
    );
    expect(screen.getByTestId('playlist-guard').textContent).toContain(
      '認可が有効でない',
    );
    expect(screen.getByTestId('playlist-load').hasAttribute('disabled')).toBe(
      true,
    );
    expect(screen.getByTestId('spotify-connect').textContent).toContain(
      '再認可',
    );
  });

  it('未接続でも一覧操作は無効化され再認可導線が出る', () => {
    const send = createSend({});
    renderSection(send, createLink({ connected: false, expiresAt: '' }));
    expect(screen.getByTestId('playlist-guard')).not.toBeNull();
    expect(screen.getByTestId('playlist-load').hasAttribute('disabled')).toBe(
      true,
    );
  });

  it('直近の連携エラーがあれば内容と再試行導線を出す', () => {
    const send = createSend({});
    renderSection(send, createLink({ lastError: '認可応答を照合できませんでした' }));
    expect(screen.getByTestId('spotify-last-error').textContent).toContain(
      '認可応答を照合できませんでした',
    );
    expect(screen.getByTestId('spotify-connect')).not.toBeNull();
  });
});

describe('SpotifyPlaylistSection / 曲一覧', () => {
  it('読み込み前は未読込の案内を出す', () => {
    renderSection(fetchOk);
    expect(screen.getByTestId('playlist-not-loaded')).not.toBeNull();
    expect(screen.queryByTestId('playlist-rows')).toBeNull();
  });

  it('読み込みで曲名・アーティスト・アルバム・曲数を表示する', async () => {
    const send = createSend({ [spotifyFetchPlaylistMessage.name]: [ok(view)] });
    renderSection(send);
    await loadPlaylist();

    expect(send).toHaveBeenCalledWith(spotifyFetchPlaylistMessage.name, undefined);
    const rows = screen.getAllByTestId('playlist-row');
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toContain('テスト楽曲 甲');
    expect(rows[0]?.textContent).toContain('架空楽団、架空作曲家');
    expect(rows[0]?.textContent).toContain('架空アルバム');
    expect(screen.getByTestId('playlist-count').textContent).toContain(
      '取得時 3 曲',
    );
  });

  it('再生中の曲を trackUri の照合で識別して表示する', async () => {
    const send = createSend({ [spotifyFetchPlaylistMessage.name]: [ok(view)] });
    renderSection(send, createLink(), uri('2'));
    await loadPlaylist();

    const rows = screen.getAllByTestId('playlist-row');
    expect(rows[1]?.textContent).toContain('再生中');
    expect(rows[0]?.textContent).not.toContain('再生中');
    expect(screen.getAllByTestId('playlist-row-now-playing')).toHaveLength(1);
  });

  it('行の再生ボタンは「この曲から再生する」を示し、押すとその曲の URI で bgm:playTrack を送る', async () => {
    const send = createSend({
      [spotifyFetchPlaylistMessage.name]: [ok(view)],
      'bgm:playTrack': [ok({ applied: true })],
    });
    renderSection(send);
    await loadPlaylist();

    const play = screen.getByTestId('playlist-row-play-1');
    expect(play.getAttribute('title')).toBe('この曲から再生する');
    expect(play.getAttribute('aria-label')).toBe('この曲から再生する');
    // 行が出ているかぎり常時活性(未確定編集かどうかで事前に塞がない)。
    expect(play.hasAttribute('disabled')).toBe(false);

    fireEvent.click(play);

    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('bgm:playTrack', {
        trackUri: uri('2'),
      });
    });
  });

  it('認可が有効でなくても行の再生ボタンは活性のままにする', async () => {
    const send = createSend({ [spotifyFetchPlaylistMessage.name]: [ok(view)] });
    const rendered = renderSection(send);
    await loadPlaylist();

    rendered.rerender(
      sectionElement(send, createLink({ connected: false, expiresAt: '' })),
    );

    expect(
      screen.getByTestId('playlist-row-play-0').hasAttribute('disabled'),
    ).toBe(false);
    expect(
      screen.getAllByTestId('playlist-row-remove')[0]?.hasAttribute('disabled'),
    ).toBe(true);
  });

  it('行の再生に失敗したら既存の ack バナーでエラーを示す', async () => {
    const send = createSend({
      [spotifyFetchPlaylistMessage.name]: [ok(view)],
      'bgm:playTrack': [
        err(appError('EXTERNAL', 'プレイヤーに接続できませんでした')),
      ],
    });
    renderSection(send);
    await loadPlaylist();

    fireEvent.click(screen.getByTestId('playlist-row-play-0'));

    const banner = await screen.findByTestId('ack-banner-error');
    expect(banner.textContent).toContain('外部サービス');
  });

  it('選曲理由を表示し、変更を保存すると専用 Message を送る', async () => {
    const send = createSend({ [spotifyFetchPlaylistMessage.name]: [ok(view)] });
    renderSection(send, createLink(), undefined, {
      entries: [{ trackUri: uri('1'), reason: '配信のテーマ曲' }],
    });
    await loadPlaylist();
    const input = document.querySelector<HTMLInputElement>('input[aria-label="選曲理由"]');
    expect(input?.value).toBe('配信のテーマ曲');
    fireEvent.change(screen.getAllByRole('textbox', { name: '選曲理由' })[0] ?? document.body, { target: { value: '  オープニング  ' } });
    fireEvent.click(screen.getAllByRole('button', { name: '保存' })[0] ?? document.body);
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('bgm:setTrackReason', {
        trackUri: uri('1'), reason: '  オープニング  ',
      });
    });
  });

  it('保存済み理由が削除されたら古い下書きを復元しない', async () => {
    const send = createSend({
      [spotifyFetchPlaylistMessage.name]: [ok(view)],
      'bgm:setTrackReason': [ok({ applied: true })],
    });
    const rendered = renderSection(send);
    await loadPlaylist();
    const input = screen.getAllByRole('textbox', { name: '選曲理由' })[0] ?? document.body;
    fireEvent.change(input, { target: { value: '理由A' } });
    fireEvent.click(screen.getAllByRole('button', { name: '保存' })[0] ?? document.body);
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('bgm:setTrackReason', { trackUri: uri('1'), reason: '理由A' });
    });
    rendered.rerender(sectionElement(send, createLink(), undefined, {
      entries: [{ trackUri: uri('1'), reason: '理由A' }],
    }));
    rendered.rerender(sectionElement(send));
    expect(document.querySelector<HTMLInputElement>('input[aria-label="選曲理由"]')?.value).toBe('');
    expect(screen.getAllByRole('button', { name: '保存' })[0]?.hasAttribute('disabled')).toBe(true);
  });

  it('再読込で同じ位置の曲が変わったら別の曲の下書きを送らない', async () => {
    const changedView = { ...view, items: [track('4', 'テスト楽曲 丁'), ...view.items.slice(1)] };
    const send = createSend({ [spotifyFetchPlaylistMessage.name]: [ok(view), ok(changedView)] });
    renderSection(send);
    await loadPlaylist();
    fireEvent.change(screen.getAllByRole('textbox', { name: '選曲理由' })[0] ?? document.body, {
      target: { value: '曲甲の理由' },
    });
    fireEvent.click(screen.getByTestId('playlist-load'));
    await waitFor(() => {
      expect(screen.getAllByTestId('playlist-row-name')[0]?.textContent).toBe('テスト楽曲 丁');
    });
    const input = screen.getAllByRole('textbox', { name: '選曲理由' })[0] ?? document.body;
    expect(document.querySelector<HTMLInputElement>('input[aria-label="選曲理由"]')?.value).toBe('');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(send.mock.calls.filter((call) => call[0] === 'bgm:setTrackReason')).toHaveLength(0);
  });

  it('IME変換中のEnterでは保存せず、変換後のEnterで一度保存する', async () => {
    const send = createSend({
      [spotifyFetchPlaylistMessage.name]: [ok(view)],
      'bgm:setTrackReason': [ok({ applied: true })],
    });
    renderSection(send);
    await loadPlaylist();
    const input = screen.getAllByRole('textbox', { name: '選曲理由' })[0] ?? document.body;
    fireEvent.change(input, { target: { value: '理由' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229, isComposing: false });
    expect(send.mock.calls.filter((call) => call[0] === 'bgm:setTrackReason')).toHaveLength(0);
    fireEvent.keyDown(input, { key: 'Enter', isComposing: false });
    expect(send.mock.calls.filter((call) => call[0] === 'bgm:setTrackReason')).toEqual([
      ['bgm:setTrackReason', { trackUri: uri('1'), reason: '理由' }],
    ]);
  });

  it('変更がない保存は無効で、空にして保存すると削除を送る', async () => {
    const send = createSend({ [spotifyFetchPlaylistMessage.name]: [ok(view)] });
    renderSection(send, createLink(), undefined, {
      entries: [{ trackUri: uri('1'), reason: '既存理由' }],
    });
    await loadPlaylist();
    const save = screen.getAllByRole('button', { name: '保存' })[0];
    expect(save?.hasAttribute('disabled')).toBe(true);
    const input = screen.getAllByRole('textbox', { name: '選曲理由' })[0] ?? document.body;
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(save ?? document.body);
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('bgm:setTrackReason', {
        trackUri: uri('1'), reason: '',
      });
    });
  });

  it('理由の保存失敗を表示し、認可切れでも理由入力を操作できる', async () => {
    const send = createSend({
      [spotifyFetchPlaylistMessage.name]: [ok(view)],
      'bgm:setTrackReason': [err(appError('EXTERNAL', '保存失敗'))],
    });
    const rendered = renderSection(send);
    await loadPlaylist();
    rendered.rerender(sectionElement(send, createLink({ connected: false, expiresAt: '' })));
    const input = screen.getAllByRole('textbox', { name: '選曲理由' })[0] ?? document.body;
    expect(input.hasAttribute('disabled')).toBe(false);
    fireEvent.change(input, { target: { value: '保存したい理由' } });
    const save = screen.getAllByRole('button', { name: '保存' })[0];
    expect(save?.hasAttribute('disabled')).toBe(false);
    fireEvent.click(save ?? document.body);
    const banner = await screen.findByTestId('ack-banner-error');
    expect(banner.textContent).toContain('外部サービス');
  });

  it('理由の保存はプレイリストの未確定変更を作らない', async () => {
    const send = createSend({
      [spotifyFetchPlaylistMessage.name]: [ok(view)],
      'bgm:setTrackReason': [ok({ applied: true })],
    });
    renderSection(send);
    await loadPlaylist();
    fireEvent.change(screen.getAllByRole('textbox', { name: '選曲理由' })[0] ?? document.body, {
      target: { value: '理由' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: '保存' })[0] ?? document.body);
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('bgm:setTrackReason', { trackUri: uri('1'), reason: '理由' });
    });
    expect(screen.getByTestId('playlist-pending-summary').textContent).toBe('未確定の変更はありません');
    expect(screen.getByTestId('playlist-commit').hasAttribute('disabled')).toBe(true);
  });

  it('一覧取得の失敗はバナーで表示し一覧を出さない', async () => {
    const send = createSend({
      [spotifyFetchPlaylistMessage.name]: [
        err(appError('EXTERNAL', 'プレイリストの取得に失敗しました')),
      ],
    });
    renderSection(send);
    fireEvent.click(screen.getByTestId('playlist-load'));

    const banner = await screen.findByTestId('ack-banner-error');
    expect(banner.textContent).toContain('外部サービス');
    expect(screen.queryByTestId('playlist-rows')).toBeNull();
  });
});

describe('SpotifyPlaylistSection / 編集(プレビュー → 確定)', () => {
  it('確定の応答待ち中に続けた編集は未確定のまま残し、次の確定で送る', async () => {
    const committed = Promise.withResolvers<Result<{ readonly snapshotId: string }, AppError>>();
    const send = vi.fn().mockResolvedValue(ok(view));
    renderSection(send);
    await loadPlaylist();
    send.mockReturnValueOnce(committed.promise).mockResolvedValue(ok({ snapshotId: 'snapshot-3' }));
    fireEvent.click(screen.getAllByTestId('playlist-row-remove')[0] ?? document.body);
    fireEvent.click(screen.getByTestId('playlist-commit'));
    fireEvent.click(screen.getAllByTestId('playlist-row-remove')[0] ?? document.body);
    await act(async () => { committed.resolve(ok({ snapshotId: 'snapshot-2' })); await committed.promise; });
    expect(screen.getByTestId('playlist-count').textContent).toBe('取得時 2 曲 / 編集中 1 曲');
    expect(screen.getByTestId('playlist-commit').hasAttribute('disabled')).toBe(false);
    fireEvent.click(screen.getByTestId('playlist-commit'));
    await waitFor(() => {
      expect(send).toHaveBeenLastCalledWith(spotifyCommitPlaylistMessage.name, {
        expectedSnapshotId: 'snapshot-2', expectedTrackUris: [uri('2'), uri('3')], trackUris: [uri('3')],
      });
    });
  });

  it('確定待ち中の再読込と続けた編集を未確定のまま残す', async () => {
    const committed = Promise.withResolvers<Result<{ readonly snapshotId: string }, AppError>>();
    const send = vi.fn().mockResolvedValue(ok(view));
    renderSection(send);
    await loadPlaylist();
    send.mockReturnValueOnce(committed.promise).mockResolvedValue(ok(latestView));
    fireEvent.click(screen.getAllByTestId('playlist-row-remove')[0] ?? document.body);
    fireEvent.click(screen.getByTestId('playlist-commit'));
    fireEvent.click(screen.getByTestId('playlist-load'));
    await waitFor(() => { expect(screen.getAllByTestId('playlist-row')).toHaveLength(4); });
    fireEvent.click(screen.getAllByTestId('playlist-row-remove')[0] ?? document.body);
    await act(async () => { committed.resolve(ok({ snapshotId: 'snapshot-2' })); await committed.promise; });
    expect(screen.getByTestId('playlist-count').textContent).toBe('取得時 2 曲 / 編集中 3 曲');
    fireEvent.click(screen.getByTestId('playlist-commit'));
    await waitFor(() => {
      expect(send).toHaveBeenLastCalledWith(spotifyCommitPlaylistMessage.name, {
        expectedSnapshotId: 'snapshot-2',
        expectedTrackUris: [uri('2'), uri('3')],
        trackUris: [uri('2'), uri('3'), uri('4')],
      });
    });
  });

  it('読み込み直後は未確定の変更なしと表示し確定・破棄を無効化する', async () => {
    const send = createSend({ [spotifyFetchPlaylistMessage.name]: [ok(view)] });
    renderSection(send);
    await loadPlaylist();

    expect(screen.getByTestId('playlist-pending-summary').textContent).toBe(
      '未確定の変更はありません',
    );
    expect(screen.getByTestId('playlist-commit').hasAttribute('disabled')).toBe(
      true,
    );
    expect(screen.getByTestId('playlist-discard').hasAttribute('disabled')).toBe(
      true,
    );
  });

  it('削除すると行が減り差分要約に削除件数が出る', async () => {
    const send = createSend({ [spotifyFetchPlaylistMessage.name]: [ok(view)] });
    renderSection(send);
    await loadPlaylist();

    fireEvent.click(screen.getAllByTestId('playlist-row-remove')[0] ?? document.body);
    expect(screen.getAllByTestId('playlist-row')).toHaveLength(2);
    expect(screen.getByTestId('playlist-pending-summary').textContent).toContain(
      '削除 1 件',
    );
    // 削除しただけでは Spotify へ送らない(確定するまでプレビュー)。
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('破棄すると編集前(base)の並びへ戻る', async () => {
    const send = createSend({ [spotifyFetchPlaylistMessage.name]: [ok(view)] });
    renderSection(send);
    await loadPlaylist();

    fireEvent.click(screen.getAllByTestId('playlist-row-remove')[0] ?? document.body);
    expect(screen.getAllByTestId('playlist-row')).toHaveLength(2);

    fireEvent.click(screen.getByTestId('playlist-discard'));
    expect(screen.getAllByTestId('playlist-row')).toHaveLength(3);
    expect(screen.getByTestId('playlist-pending-summary').textContent).toBe(
      '未確定の変更はありません',
    );
  });

  it('確定は取得時の snapshot と編集後の曲順を送り、成功で未確定なしへ戻る', async () => {
    const send = createSend({
      [spotifyFetchPlaylistMessage.name]: [ok(view)],
      [spotifyCommitPlaylistMessage.name]: [
        ok({ snapshotId: 'snapshot-2' }),
        ok({ snapshotId: 'snapshot-3' }),
      ],
    });
    renderSection(send);
    await loadPlaylist();

    fireEvent.click(
      screen.getAllByTestId('playlist-row-remove')[0] ?? document.body,
    );
    fireEvent.click(screen.getByTestId('playlist-commit'));

    await waitFor(() => {
      expect(send).toHaveBeenCalledWith(spotifyCommitPlaylistMessage.name, {
        expectedSnapshotId: 'snapshot-1',
        expectedTrackUris: [uri('1'), uri('2'), uri('3')],
        trackUris: [uri('2'), uri('3')],
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId('playlist-pending-summary').textContent).toBe(
        '未確定の変更はありません',
      );
    });
    expect(screen.getByTestId('playlist-count').textContent).toContain(
      '取得時 2 曲',
    );
    expect(screen.queryByTestId('playlist-commit-notice')).toBeNull();
    fireEvent.click(
      screen.getAllByTestId('playlist-row-remove')[0] ?? document.body,
    );
    fireEvent.click(screen.getByTestId('playlist-commit'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith(spotifyCommitPlaylistMessage.name, {
        expectedSnapshotId: 'snapshot-2',
        expectedTrackUris: [uri('2'), uri('3')],
        trackUris: [uri('3')],
      });
    });
  });

  it('競合(CONFLICT)は同梱された最新一覧で base だけを差し替え編集内容を保持する', async () => {
    const send = createSend({
      [spotifyFetchPlaylistMessage.name]: [ok(view)],
      [spotifyCommitPlaylistMessage.name]: [
        err(
          appErrorWithDetails(
            'CONFLICT',
            'プレイリストが別の操作で変更されています',
            { latest: latestView },
          ),
        ),
      ],
    });
    renderSection(send);
    await loadPlaylist();

    fireEvent.click(screen.getAllByTestId('playlist-row-remove')[0] ?? document.body);
    fireEvent.click(screen.getByTestId('playlist-commit'));

    await waitFor(() => {
      expect(screen.getByTestId('playlist-commit-notice').textContent).toContain(
        '他の場所で編集されています',
      );
    });
    // base は最新(4 曲)へ差し替わり、working(2 曲)は保持される。
    expect(screen.getByTestId('playlist-count').textContent).toContain(
      '取得時 4 曲',
    );
    expect(screen.getAllByTestId('playlist-row')).toHaveLength(2);
    // 最新一覧が同梱されているため再取得はしない(取得は最初の 1 回だけ)。
    expect(
      send.mock.calls.filter(
        (call) => call[0] === spotifyFetchPlaylistMessage.name,
      ),
    ).toHaveLength(1);
  });

  it('競合で最新一覧が同梱されていなければ再取得して base だけを更新する', async () => {
    const send = createSend({
      [spotifyFetchPlaylistMessage.name]: [ok(view), ok(latestView)],
      [spotifyCommitPlaylistMessage.name]: [
        err(
          appErrorWithDetails(
            'CONFLICT',
            'プレイリストが別の操作で変更されています',
            { latest: null },
          ),
        ),
      ],
    });
    renderSection(send);
    await loadPlaylist();

    fireEvent.click(screen.getAllByTestId('playlist-row-remove')[0] ?? document.body);
    fireEvent.click(screen.getByTestId('playlist-commit'));

    await waitFor(() => {
      expect(screen.getByTestId('playlist-count').textContent).toContain(
        '取得時 4 曲',
      );
    });
    expect(screen.getAllByTestId('playlist-row')).toHaveLength(2);
  });

  it('反映失敗の後始末で走る自動再取得は読込成功バナーを出さない', async () => {
    const send = createSend({
      [spotifyFetchPlaylistMessage.name]: [ok(view), ok(latestView)],
      [spotifyCommitPlaylistMessage.name]: [
        err(
          appErrorWithDetails(
            'CONFLICT',
            'プレイリストが別の操作で変更されています',
            { latest: null },
          ),
        ),
      ],
    });
    renderSection(send);
    await loadPlaylist();
    // 手動読込の直後は成功バナーが出ている(読込そのものの成否は伝える)。
    expect(screen.getByTestId('ack-banner-success')).not.toBeNull();

    fireEvent.click(screen.getAllByTestId('playlist-row-remove')[0] ?? document.body);
    fireEvent.click(screen.getByTestId('playlist-commit'));

    await waitFor(() => {
      expect(screen.getByTestId('playlist-count').textContent).toContain(
        '取得時 4 曲',
      );
    });
    // 反映は失敗しているため、「読み込みました」を失敗通知と並べて出さない。
    expect(screen.queryByTestId('ack-banner-success')).toBeNull();
    expect(screen.getByTestId('playlist-commit-notice').textContent).toContain(
      '他の場所で編集されています',
    );
  });

  it('反映の途中失敗(EXTERNAL)は再取得で base だけを更新し編集内容を保持する', async () => {
    const send = createSend({
      [spotifyFetchPlaylistMessage.name]: [ok(view), ok(latestView)],
      [spotifyCommitPlaylistMessage.name]: [
        err(appError('EXTERNAL', 'プレイリストの保存に失敗しました')),
      ],
    });
    renderSection(send);
    await loadPlaylist();

    fireEvent.click(screen.getAllByTestId('playlist-row-remove')[0] ?? document.body);
    fireEvent.click(screen.getByTestId('playlist-commit'));

    await waitFor(() => {
      expect(screen.getByTestId('playlist-commit-notice').textContent).toContain(
        '反映が完了していません',
      );
    });
    await waitFor(() => {
      expect(screen.getByTestId('playlist-count').textContent).toContain(
        '取得時 4 曲',
      );
    });
    expect(screen.getAllByTestId('playlist-row')).toHaveLength(2);
    expect(screen.queryByTestId('ack-banner-success')).toBeNull();
  });

  it('再読込すると失敗通知が消え読込の結果が改めてバナーに出る', async () => {
    const send = createSend({
      [spotifyFetchPlaylistMessage.name]: [ok(view), ok(latestView)],
      [spotifyCommitPlaylistMessage.name]: [
        err(appError('EXTERNAL', 'プレイリストの保存に失敗しました')),
      ],
    });
    renderSection(send);
    await loadPlaylist();

    fireEvent.click(screen.getAllByTestId('playlist-row-remove')[0] ?? document.body);
    fireEvent.click(screen.getByTestId('playlist-commit'));
    await waitFor(() => {
      expect(screen.getByTestId('playlist-commit-notice')).not.toBeNull();
    });
    // 失敗通知の直後は自動の再取得が走っていて、再読込ボタンは押せない。
    await waitFor(() => {
      expect(screen.getByTestId('playlist-count').textContent).toContain('取得時 4 曲');
    });
    expect(screen.getByTestId('playlist-load').getAttribute('disabled')).toBeNull();

    fireEvent.click(screen.getByTestId('playlist-load'));
    await waitFor(() => {
      expect(screen.queryByTestId('playlist-commit-notice')).toBeNull();
    });
    await waitFor(() => {
      expect(screen.getByTestId('ack-banner-success').textContent).toContain(
        '一覧を読み込みました（4 曲）',
      );
    });
    // 再読込は base と working を揃え直すため未確定はなくなる。
    expect(screen.getAllByTestId('playlist-row')).toHaveLength(4);
    expect(screen.getByTestId('playlist-pending-summary').textContent).toBe(
      '未確定の変更はありません',
    );
  });
});

describe('SpotifyPlaylistSection / 曲の検索と追加', () => {
  it('検索中に変えた最新の検索語を送信し、次の成功まで前の結果を保持する', async () => {
    const searched = Promise.withResolvers<Result<readonly SpotifyTrackDTO[], AppError>>();
    const latestSearch = Promise.withResolvers<Result<readonly SpotifyTrackDTO[], AppError>>();
    const send = vi.fn().mockResolvedValue(ok(view));
    renderSection(send);
    await loadPlaylist();
    send.mockReturnValueOnce(searched.promise).mockReturnValueOnce(latestSearch.promise);
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    const input = screen.getByTestId('playlist-search-input');
    fireEvent.change(input, { target: { value: '最初' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    fireEvent.change(input, { target: { value: '途中' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    fireEvent.change(input, { target: { value: '最新' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    await act(async () => { searched.resolve(ok([track('7', '古い検索結果')])); await searched.promise; });
    expect(send).toHaveBeenLastCalledWith(spotifySearchTracksMessage.name, { query: '最新' });
    expect(screen.getByTestId('playlist-search-results').textContent).toContain('古い検索結果');
    await act(async () => {
      latestSearch.resolve(ok([track('8', '最新の検索結果')]));
      await latestSearch.promise;
    });
    expect(screen.getByTestId('playlist-search-results').textContent).toContain('最新の検索結果');
    expect(screen.queryByText('古い検索結果')).toBeNull();
    fireEvent.change(input, { target: { value: '' } });
    expect(screen.queryByTestId('playlist-search-results')).toBeNull();
    expect(screen.queryByText('✓ 検索結果 1 件')).toBeNull();
  });

  it('2 文字以上の入力中と失敗後は結果を残し、短い語にすると結果と失敗通知を消す', async () => {
    const next = Promise.withResolvers<Result<readonly SpotifyTrackDTO[], AppError>>();
    const send = createSend({ [spotifyFetchPlaylistMessage.name]: [ok(view)] });
    renderSection(send);
    await loadPlaylist();
    send.mockResolvedValueOnce(ok([track('8', '保持する検索結果')])).mockReturnValueOnce(next.promise);
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    const input = screen.getByTestId('playlist-search-input');
    fireEvent.change(input, { target: { value: '検索' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(screen.queryByText('✓ 検索結果 1 件')).not.toBeNull();
    for (const query of ['次の検索', '編集中']) {
      fireEvent.change(input, { target: { value: query } });
      expect(screen.getByTestId('playlist-search-results').textContent).toContain('保持する検索結果');
      expect(screen.queryByText('✓ 検索結果 1 件')).not.toBeNull();
    }
    fireEvent.change(input, { target: { value: '失敗検索' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(screen.queryByTestId('ack-banner-pending')).not.toBeNull();
    expect(screen.getByTestId('playlist-search-results').textContent).toContain('保持する検索結果');
    await act(async () => { next.resolve(err(appError('EXTERNAL', '検索失敗'))); await next.promise; });
    fireEvent.change(input, { target: { value: '編集中' } });
    expect(screen.queryByTestId('ack-banner-error')).not.toBeNull();
    expect(screen.getByTestId('playlist-search-results').textContent).toContain('保持する検索結果');
    fireEvent.change(input, { target: { value: '一' } });
    expect(screen.queryByTestId('playlist-search-results')).toBeNull();
    expect(screen.queryByTestId('ack-banner-error')).toBeNull();
  });

  it('検索領域を開き直すと入力と結果と通知を消して再検索しない', async () => {
    const link = createLink();
    const send = createSend({ [spotifyFetchPlaylistMessage.name]: [ok(view)] });
    const { rerender } = renderSection(send, link);
    await loadPlaylist();
    send.mockResolvedValueOnce(ok([track('8', '保持する検索結果')]));
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    fireEvent.change(screen.getByTestId('playlist-search-input'), { target: { value: '検索' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    rerender(sectionElement(send, { ...link, configured: false }));
    expect(screen.queryByTestId('playlist-search-input')).toBeNull();
    rerender(sectionElement(send, link));
    expect(screen.getByTestId('playlist-search-input').getAttribute('value')).toBe('');
    expect(screen.queryByTestId('playlist-search-results')).toBeNull();
    expect(screen.queryByText('✓ 検索結果 1 件')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(send.mock.calls.filter(([name]) => name === spotifySearchTracksMessage.name)).toHaveLength(1);
    fireEvent.change(screen.getByTestId('playlist-search-input'), { target: { value: '未送信' } });
    rerender(sectionElement(send, { ...link, configured: false }));
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(send.mock.calls.filter(([name]) => name === spotifySearchTracksMessage.name)).toHaveLength(1);
  });

  it('2 文字未満では検索せず、2 文字以上の入力が 300ms 静まると 1 回だけ検索する', async () => {
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const send = createSend({
      [spotifyFetchPlaylistMessage.name]: [ok(view)],
      [spotifySearchTracksMessage.name]: [ok([track('7', 'テスト楽曲 庚')])],
    });
    renderSection(send);
    await loadPlaylist();

    const searchCalls = (): readonly unknown[] =>
      send.mock.calls.filter(
        (call) => call[0] === spotifySearchTracksMessage.name,
      );

    vi.useFakeTimers();
    const input = screen.getByTestId('playlist-search-input');

    fireEvent.change(input, { target: { value: 'テ' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(searchCalls()).toHaveLength(0);

    fireEvent.change(input, { target: { value: 'テス' } });
    fireEvent.change(input, { target: { value: 'テスト' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(299);
    });
    expect(searchCalls()).toHaveLength(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(searchCalls()).toHaveLength(1);
    expect(send).toHaveBeenCalledWith(spotifySearchTracksMessage.name, {
      query: 'テスト',
    });
  });

  it('検索結果から選ぶと編集中の末尾へ追加され差分要約に追加件数が出る', async () => {
    const send = createSend({
      [spotifyFetchPlaylistMessage.name]: [ok(view)],
      [spotifySearchTracksMessage.name]: [ok([track('7', 'テスト楽曲 庚')])],
    });
    renderSection(send);
    await loadPlaylist();

    fireEvent.change(screen.getByTestId('playlist-search-input'), {
      target: { value: 'テスト' },
    });
    const addButtons = await screen.findAllByTestId(
      'playlist-search-add',
      {},
      { timeout: 2000 },
    );
    fireEvent.click(addButtons[0] ?? document.body);

    const rows = screen.getAllByTestId('playlist-row');
    expect(rows).toHaveLength(4);
    expect(rows[3]?.textContent).toContain('テスト楽曲 庚');
    expect(screen.getByTestId('playlist-pending-summary').textContent).toContain(
      '追加 1 件',
    );
    expect(screen.getByTestId('playlist-count').textContent).toContain(
      '編集中 4 曲',
    );
  });
});

it.each([
  { query: '', fails: false, restart: false },
  { query: '一', fails: true, restart: false },
  { query: '', fails: true, restart: true },
  { query: '一', fails: false, restart: true },
])('検索中に「$query」へ戻すと結果と通知を消し遅延応答を無視する（失敗=$fails、再検索=$restart）',
  async ({ query, fails, restart }) => {
    const searched = Promise.withResolvers<Result<readonly SpotifyTrackDTO[], AppError>>();
    const latest = Promise.withResolvers<Result<readonly SpotifyTrackDTO[], AppError>>();
    const send = createSend({ [spotifyFetchPlaylistMessage.name]: [ok(view)] });
    renderSection(send);
    await loadPlaylist();
    send.mockResolvedValueOnce(ok([track('8', '消去する曲')]))
      .mockReturnValueOnce(searched.promise).mockReturnValueOnce(latest.promise);
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    const input = screen.getByTestId('playlist-search-input');
    fireEvent.change(input, { target: { value: '検索' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(screen.getByTestId('playlist-search-results').textContent).toContain('消去する曲');
    fireEvent.change(input, { target: { value: query } });
    expect(screen.queryByTestId('playlist-search-results')).toBeNull();
    expect(screen.queryByText('✓ 検索結果 1 件')).toBeNull();
    fireEvent.change(input, { target: { value: '検索中' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(screen.queryByTestId('ack-banner-pending')).not.toBeNull();
    fireEvent.change(input, { target: { value: '送信待ち' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    fireEvent.change(input, { target: { value: query } });
    expect(screen.queryByTestId('playlist-search-results')).toBeNull();
    expect(screen.queryByTestId('ack-banner-pending')).toBeNull();
    if (restart) {
      fireEvent.change(input, { target: { value: '再検索' } });
      await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    }
    await act(async () => {
      searched.resolve(fails ? err(appError('EXTERNAL', '検索失敗')) : ok([track('9', '遅延した曲')]));
      await searched.promise;
    });
    expect(screen.queryByTestId('playlist-search-results')).toBeNull();
    expect(screen.queryByText('✓ 検索結果 1 件')).toBeNull();
    expect(screen.queryByTestId('ack-banner-error')).toBeNull();
    if (restart) {
      expect(send).toHaveBeenLastCalledWith(spotifySearchTracksMessage.name, { query: '再検索' });
      await act(async () => { latest.resolve(ok([track('7', '再検索した曲')])); await latest.promise; });
      expect(screen.getByTestId('playlist-search-results').textContent).toContain('再検索した曲');
      expect(screen.queryByText('✓ 検索結果 1 件')).not.toBeNull();
    } else {
      expect(screen.queryByTestId('ack-banner-pending')).toBeNull();
    }
    expect(send.mock.calls.filter(([name]) => name === spotifySearchTracksMessage.name))
      .toHaveLength(restart ? 3 : 2);
  });
