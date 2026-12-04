import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BgmStatusDTO } from '@/application/bgm-playback-read-contract';
import { basicMaster, displayMaster, gameRow, masterFromRows } from '@/test/scenario/fixtures';
import { createScenarioWorld } from '@/test/scenario/scenario-world';
import { refreshWaiting, single, singleWithQuery, waiting } from '@/test/scenario/screens';
import { finishRunner, game, importMaster, reflectNextGame, startRunner, switchToGame } from '@/test/scenario/steps';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-06-21T01:00:00.000Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('待機画面と BGM', () => {
  it('切り替え直後に現在のゲームを次のゲームに表示する', async () => {
    using world = createScenarioWorld(basicMaster());
    await importMaster(world);
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(1000);
    await finishRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(1000);

    await reflectNextGame(world, 'レダ族の集落');

    expect(waiting(world).getByTestId('next-game-title').textContent).toBe('リモージュ');
  });

  it('ゲームに切り替えて開始すると待機画面の次のゲームが進む', async () => {
    using world = createScenarioWorld(basicMaster());
    await importMaster(world);

    await switchToGame(world, 'レダ族の集落');
    await world.advance(1000);

    expect(waiting(world).getByTestId('next-game-title').textContent).toBe('レダ族の集落');
    cleanup();

    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(1000);

    expect(waiting(world).getByTestId('next-game-title').textContent).toBe('リモージュ');
  });

  it('選曲理由を登録すると再生中の曲に対応する理由だけが表示される', async () => {
    using world = createScenarioWorld(basicMaster());
    const status = world.replicant('bgmStatus');
    const playing: BgmStatusDTO = {
      configured: true,
      connected: true,
      playbackState: 'playing',
      nowPlaying: {
        trackUri: 'spotify:track:far-west-ocean',
        trackName: 'RELEASE OF THE FAR WEST OCEAN',
        albumName: 'イースVI -ナピシュテムの匣- オリジナル・サウンドトラック',
        artistNames: ['Falcom Sound Team jdk'],
      },
      volumePercent: 50,
      streamPort: 9091,
    };
    await world.success('bgm:setTrackReason', {
      trackUri: 'spotify:track:far-west-ocean',
      reason: '走者のリクエストです',
    });
    await world.success('bgm:setTrackReason', {
      trackUri: 'spotify:track:pirate-ship',
      reason: '解説のリクエストです',
    });

    // eslint-disable-next-line functional/immutable-data -- テスト境界: go-librespot の状態を反映する
    status.value = playing;

    const screen = waiting(world);
    expect(screen.getByTestId('waiting-bgm-track-reason-text').textContent).toBe('走者のリクエストです');
    await act(async () => {
      await world.advance(1000);
    });

    // eslint-disable-next-line functional/immutable-data -- テスト境界: go-librespot の状態を反映する
    status.value = {
      ...playing,
      nowPlaying: {
        trackUri: 'spotify:track:pirate-ship',
        trackName: 'THE PIRATE SHIP',
        albumName: 'イースVI -ナピシュテムの匣- オリジナル・サウンドトラック',
        artistNames: ['Falcom Sound Team jdk'],
      },
    };

    refreshWaiting(world, screen);
    await act(async () => {
      await world.advance(1000);
    });
    expect(screen.getByTestId('waiting-bgm-track-reason-text').textContent).toBe('解説のリクエストです');
    await act(async () => {
      await world.advance(1000);
    });

    // eslint-disable-next-line functional/immutable-data -- テスト境界: go-librespot の状態を反映する
    status.value = {
      ...playing,
      nowPlaying: {
        trackUri: 'spotify:track:quatera-woods',
        trackName: 'QUATERA WOODS',
        albumName: 'イースVI -ナピシュテムの匣- オリジナル・サウンドトラック',
        artistNames: ['Falcom Sound Team jdk'],
      },
    };

    refreshWaiting(world, screen);
    await act(async () => {
      await world.advance(1000);
    });
    expect(screen.queryByTestId('waiting-bgm-track-reason')).toBeNull();

    // eslint-disable-next-line functional/immutable-data -- テスト境界: go-librespot の状態を反映する
    status.value = playing;
    refreshWaiting(world, screen);
    await act(async () => {
      await world.advance(1000);
    });
    expect(screen.getByTestId('waiting-bgm-track-reason-text').textContent).toBe('走者のリクエストです');

    // eslint-disable-next-line functional/immutable-data -- テスト境界: go-librespot の状態を反映する
    status.value = {
      ...playing,
      playbackState: 'paused',
    };
    refreshWaiting(world, screen);
    await act(async () => {
      await world.advance(1000);
    });
    expect(screen.queryByTestId('waiting-bgm-track-reason')).toBeNull();

    // eslint-disable-next-line functional/immutable-data -- テスト境界: go-librespot の状態を反映する
    status.value = playing;
    refreshWaiting(world, screen);
    await act(async () => {
      await world.advance(1000);
    });
    expect(screen.getByTestId('waiting-bgm-track-reason-text').textContent).toBe('走者のリクエストです');

    await world.success('bgm:setBarFrameOnly', { enabled: true });
    refreshWaiting(world, screen);
    await act(async () => {
      await world.advance(1000);
    });
    expect(screen.queryByTestId('waiting-bgm-track-reason')).toBeNull();
  });

  it('再生中に枠だけ表示へ切り替え元に戻すと曲表示が復帰する', async () => {
    using world = createScenarioWorld(basicMaster());
    // eslint-disable-next-line functional/immutable-data -- テスト境界: go-librespot の状態を反映する
    world.replicant('bgmStatus').value = {
      configured: true,
      connected: true,
      playbackState: 'playing',
      nowPlaying: {
        trackUri: 'spotify:track:far-west-ocean',
        trackName: 'RELEASE OF THE FAR WEST OCEAN',
        albumName: 'イースVI -ナピシュテムの匣- オリジナル・サウンドトラック',
        artistNames: ['Falcom Sound Team jdk'],
      },
      volumePercent: 50,
      streamPort: 9091,
    };

    await world.success('bgm:setBarFrameOnly', { enabled: true });

    const frame = waiting(world);
    expect(frame.getByTestId('waiting-bgm-bar-frame-only')).toBeTruthy();
    expect(frame.queryByTestId('waiting-bgm-text')).toBeNull();
    cleanup();

    await world.success('bgm:setBarFrameOnly', { enabled: false });

    expect(waiting(world).getByTestId('waiting-bgm-text').textContent)
      .toBe([
        'RELEASE OF THE FAR WEST OCEAN',
        'イースVI -ナピシュテムの匣- オリジナル・サウンドトラック',
        'Copyright © Nihon Falcom Corporation',
      ].join(' / '));
  });

  it('BGM 未設定で再生が失敗してもゲームの進行を続けられる', async () => {
    using world = createScenarioWorld(basicMaster());
    await importMaster(world);

    const result = await world.send('bgm:play', {});
    await startRunner(world, 'レダ族の集落', 'アドル');
    await world.advance(1000);

    expect(result).toMatchObject({
      success: false,
      error: {
        code: 'VALIDATION',
        message: 'BGM が未設定です(BGM_PLAYLIST_URI を確認してください)',
      },
    });
    expect(waiting(world).getByTestId('next-game-title').textContent).toBe('リモージュ');
  });

  it('QR コードが二つなら 30 秒ごとに切り替わり一つなら固定される', async () => {
    using world = createScenarioWorld(basicMaster());

    await world.success('qrCodes:set', {
      left: 'https://example.com/leda',
      right: 'https://example.com/limoge',
    });

    const first = waiting(world);
    expect(first.getByTestId('waiting-qr-left').getAttribute('aria-hidden')).toBe('true');
    expect(first.getByTestId('waiting-qr-right').getAttribute('aria-hidden')).toBe('false');
    cleanup();

    await world.advance(29999);

    const beforeSwitch = waiting(world);
    expect(beforeSwitch.getByTestId('waiting-qr-left').getAttribute('aria-hidden')).toBe('true');
    expect(beforeSwitch.getByTestId('waiting-qr-right').getAttribute('aria-hidden')).toBe('false');
    cleanup();

    await world.advance(1);

    const second = waiting(world);
    expect(second.getByTestId('waiting-qr-left').getAttribute('aria-hidden')).toBe('false');
    expect(second.getByTestId('waiting-qr-right').getAttribute('aria-hidden')).toBe('true');
    cleanup();

    await world.success('qrCodes:set', {
      left: 'https://example.com/leda',
      right: '',
    });
    await world.advance(30000);

    const fixed = waiting(world);
    expect(fixed.getByTestId('waiting-qr-left').getAttribute('aria-hidden')).toBe('false');
    expect(fixed.queryByTestId('waiting-qr-right')).toBeNull();
    cleanup();

    await world.success('qrCodes:set', {
      left: '',
      right: '',
    });

    expect(waiting(world).queryByTestId('waiting-qr-panel')).toBeNull();
  });

  it('情報バーを並列から交互表示に切り替えると告知が順番に表示される', async () => {
    using world = createScenarioWorld(basicMaster());
    await importMaster(world);
    await switchToGame(world, 'レダ族の集落');

    await world.success('infobar:set', {
      mode: 'parallel',
      items: ['レダのお知らせ', 'リモージュのお知らせ'],
    });

    const parallel = single(world);
    expect(parallel.getByTestId('single-info-bar-item-0').textContent).toBe('レダのお知らせ');
    expect(parallel.getByTestId('single-info-bar-item-1').textContent).toBe('リモージュのお知らせ');
    expect(parallel.getByTestId('single-info-bar-item-0').closest('[aria-hidden="true"]')).toBeNull();
    expect(parallel.getByTestId('single-info-bar-item-1').closest('[aria-hidden="true"]')).toBeNull();
    cleanup();

    await world.success('infobar:set', {
      mode: 'rotation',
      items: ['レダのお知らせ', 'リモージュのお知らせ'],
      rotationIntervalSeconds: 10,
    });

    const first = single(world);
    expect(first.getByTestId('single-info-bar-item-0').getAttribute('aria-hidden')).toBe('false');
    expect(first.getByTestId('single-info-bar-item-1').getAttribute('aria-hidden')).toBe('true');
    cleanup();

    await world.advance(10000);

    const second = single(world);
    expect(second.getByTestId('single-info-bar-item-0').getAttribute('aria-hidden')).toBe('true');
    expect(second.getByTestId('single-info-bar-item-1').getAttribute('aria-hidden')).toBe('false');
    expect(second.getByTestId('single-info-bar-item-1').textContent).toBe('リモージュのお知らせ');
  });

  it('解説者を含むシートから出演者の人数に応じたカードを表示する', async () => {
    const rows = [
      gameRow({
        title: 'レダ族の集落',
        runners: 'アドル',
        time: '2026/06/21 10:00',
      }),
      gameRow({
        title: 'リモージュ',
        runners: 'ドギ',
        time: '2026/06/21 11:10',
      })
        .map((cell, index) => index === 6 ? 'オルハ' : cell),
      gameRow({
        title: 'カナン諸島',
        runners: 'イーシャ',
        time: '2026/06/21 12:20',
      })
        .map((cell, index) => index === 6 ? 'テラ, ガッシュ' : cell),
    ];
    using world = createScenarioWorld(masterFromRows(rows));
    await importMaster(world);

    await switchToGame(world, 'レダ族の集落');
    await world.advance(1000);

    const first = single(world);
    expect(first.getAllByTestId(/single-performer-.*-name$/).map((element) => element.textContent))
      .toEqual(['アドル']);
    cleanup();

    await switchToGame(world, 'リモージュ');
    await world.advance(1000);

    expect(single(world).getAllByTestId(/single-performer-.*-name$/).map((element) => element.textContent))
      .toEqual(['ドギ', 'オルハ']);
    cleanup();

    await switchToGame(world, 'カナン諸島');
    await world.advance(1000);

    expect(single(world).getAllByTestId(/single-performer-.*-name$/).map((element) => element.textContent))
      .toEqual(['イーシャ', 'テラ', 'ガッシュ']);
  });

  it('シートの画面比率と指定した比率に応じた配信画面が表示される', async () => {
    using world = createScenarioWorld(displayMaster());
    await importMaster(world);

    await switchToGame(world, 'レダ族の集落');
    await world.advance(1000);

    expect(game(world, 'レダ族の集落').aspectRatio).toBe('4:3');
    expect(single(world).getByTestId('single-screen').querySelector('[data-aspect-ratio]')
      ?.getAttribute('data-aspect-ratio')).toBe('4:3');
    cleanup();
    expect(singleWithQuery(world, '?aspect=16:9').getByTestId('single-screen')
      .querySelector('[data-aspect-ratio]')?.getAttribute('data-aspect-ratio')).toBe('16:9');
    cleanup();

    await switchToGame(world, 'リモージュ');
    await world.advance(1000);

    expect(game(world, 'リモージュ').aspectRatio).toBe('21:9');
    expect(single(world).getByTestId('kuro-screen')).toBeTruthy();
  });

  it('複数の配信先を登録すると設定した周期で表示が切り替わる', async () => {
    using world = createScenarioWorld(displayMaster());
    await importMaster(world);
    await switchToGame(world, 'レダ族の集落');
    const adol = game(world, 'レダ族の集落').performers.find(
      (performer) => performer.displayName === 'アドル',
    );
    if (adol === undefined) throw new Error('走者「アドル」が見つかりません');

    await world.success('performerAccount:set', { rotationIntervalSeconds: 10 });

    const first = single(world);
    expect(first.getByTestId(`single-performer-${adol.id}-channel-streaming-handle`).textContent).toBe('adol');
    expect(first.getByTestId(`single-performer-${adol.id}-channel-streaming`).getAttribute('aria-hidden'))
      .toBe('false');
    expect(first.getByTestId(`single-performer-${adol.id}-channel-streaming-2`).getAttribute('aria-hidden'))
      .toBe('true');
    cleanup();

    await world.advance(10000);

    const second = single(world);
    expect(second.getByTestId(`single-performer-${adol.id}-channel-streaming-2-handle`).textContent).toBe('dogi');
    expect(second.getByTestId(`single-performer-${adol.id}-channel-streaming`).getAttribute('aria-hidden'))
      .toBe('true');
    expect(second.getByTestId(`single-performer-${adol.id}-channel-streaming-2`).getAttribute('aria-hidden'))
      .toBe('false');
  });

});
