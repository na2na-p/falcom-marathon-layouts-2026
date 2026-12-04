import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { BgmStatusDTO } from '@/application/bgm-playback-read-contract';
import { BgmControlSection } from '@/bundle/dashboard/sections/bgm-control';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';

afterEach(() => {
  cleanup();
});

const createStatus = (
  overrides: Partial<BgmStatusDTO> = {},
): BgmStatusDTO => ({
  configured: true,
  connected: true,
  playbackState: 'stopped',
  nowPlaying: null,
  volumePercent: 20,
  streamPort: 9091,
  ...overrides,
});

describe('BgmControlSection', () => {
  it.each([70, 30])('音量の応答待ち中に指定した最新値 %s を欠落なく反映する', async (latest) => {
    const delivered = Promise.withResolvers<ReturnType<typeof ok<{ readonly applied: boolean }>>>();
    const send = vi.fn().mockReturnValueOnce(delivered.promise).mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection sendMessage={send} bgmStatus={createStatus()}
        bgmPlaybackModes={undefined} bgmBarFrameOnly={undefined} />,
    );
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    const slider = screen.getByTestId('bgm-volume');
    fireEvent.change(slider, { target: { value: '30' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
    fireEvent.change(slider, { target: { value: '50' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
    fireEvent.change(slider, { target: { value: String(latest) } });
    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => { delivered.resolve(ok({ applied: true })); await delivered.promise; });
    expect(send.mock.calls).toEqual(latest === 30
      ? [['bgm:setVolume', { volumePercent: 30 }]]
      : [['bgm:setVolume', { volumePercent: 30 }], ['bgm:setVolume', { volumePercent: 70 }]]);
    expect(screen.queryByTestId('ack-banner-success')).not.toBeNull();
  });

  it.each([
    { later: '再生', volumeFails: false },
    { later: '枠表示', volumeFails: false },
    { later: '操作なし', volumeFails: false },
    { later: '操作なし', volumeFails: true },
  ])('待機中の音量の送信は後の $later の結果を奪わない（音量失敗: $volumeFails）', async ({ later, volumeFails }) => {
    const first = Promise.withResolvers<ReturnType<typeof ok<{ readonly applied: boolean }>>>();
    const last = Promise.withResolvers<Result<{ readonly applied: boolean }, AppError>>();
    const send = vi.fn().mockImplementation((name: string, payload: unknown) => {
      if (name === 'bgm:setVolume') {
        return JSON.stringify(payload) === JSON.stringify({ volumePercent: 30 }) ? first.promise : last.promise;
      }
      return Promise.resolve(err(appError('EXTERNAL', '操作に失敗')));
    });
    render(
      <BgmControlSection sendMessage={send} bgmStatus={createStatus()}
        bgmPlaybackModes={undefined} bgmBarFrameOnly={undefined} />,
    );
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    fireEvent.change(screen.getByTestId('bgm-volume'), { target: { value: '30' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
    fireEvent.change(screen.getByTestId('bgm-volume'), { target: { value: '70' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
    if (later !== '操作なし') {
      fireEvent.click(screen.getByTestId(later === '再生' ? 'bgm-toggle' : 'bgm-bar-frame-only'));
      await act(async () => { await Promise.resolve(); });
      expect(screen.getByTestId('ack-banner-error').textContent).toContain('外部サービス');
    }
    await act(async () => { first.resolve(ok({ applied: true })); await first.promise; });
    expect(send).toHaveBeenLastCalledWith('bgm:setVolume', { volumePercent: 70 });
    expect(screen.queryByTestId(later === '操作なし' ? 'ack-banner-pending' : 'ack-banner-error')).not.toBeNull();
    await act(async () => {
      last.resolve(volumeFails ? err(appError('VALIDATION', '音量設定失敗')) : ok({ applied: true }));
      await last.promise;
    });
    const banner = later === '操作なし' && !volumeFails ? 'ack-banner-success' : 'ack-banner-error';
    expect(screen.queryByTestId(banner)).not.toBeNull();
    if (volumeFails) expect(screen.getByTestId(banner).textContent).toContain('入力内容に問題');
  });

  it('再生設定を表示し、変更を送信する', async () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(<BgmControlSection sendMessage={send} bgmStatus={createStatus()} bgmBarFrameOnly={undefined} bgmPlaybackModes={{ repeat: true, shuffle: false }} />);
    const repeat = screen.getByRole('checkbox', { name: 'ループ再生' });
    const shuffle = screen.getByRole('checkbox', { name: 'シャッフル再生' });
    expect(repeat.matches(':checked')).toBe(true);
    expect(shuffle.matches(':checked')).toBe(false);
    fireEvent.click(repeat);
    fireEvent.click(shuffle);
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('bgm:setRepeat', { enabled: false });
      expect(send).toHaveBeenCalledWith('bgm:setShuffle', { enabled: true });
    });
  });

  it('未設定(configured:false)のときは案内のみ表示し、操作ボタンを出さない', () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ configured: false, connected: false })}
      />,
    );
    expect(screen.getByTestId('bgm-unconfigured').textContent).toContain(
      '管理担当に設定を依頼',
    );
    expect(screen.queryByTestId('bgm-toggle')).toBeNull();
    expect(screen.queryByTestId('bgm-prev')).toBeNull();
    expect(screen.queryByTestId('bgm-next')).toBeNull();
    expect(screen.queryByTestId('bgm-volume')).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'ループ再生' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('checkbox', { name: 'シャッフル再生' }).hasAttribute('disabled')).toBe(true);
  });

  it('停止中のトグルは再生アイコンで「再生する」を示す', () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'stopped' })}
      />,
    );
    const toggle = screen.getByTestId('bgm-toggle');
    expect(toggle.getAttribute('title')).toBe('再生する');
    expect(toggle.getAttribute('aria-label')).toBe('再生する');
    expect(screen.queryByTestId('bgm-toggle-icon-play')).not.toBeNull();
    expect(screen.queryByTestId('bgm-toggle-icon-pause')).toBeNull();
  });

  it('停止中のトグルをクリックすると bgm:play を発火する', async () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'stopped' })}
      />,
    );
    fireEvent.click(screen.getByTestId('bgm-toggle'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('bgm:play', undefined);
    });
  });

  it('一時停止中(paused)のトグルも再生アイコンで、クリックで bgm:play を発火する', async () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'paused' })}
      />,
    );
    const toggle = screen.getByTestId('bgm-toggle');
    expect(toggle.getAttribute('title')).toBe('再生する');
    expect(screen.queryByTestId('bgm-toggle-icon-play')).not.toBeNull();
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('bgm:play', undefined);
    });
  });

  it('再生中のトグルは一時停止アイコンで「一時停止する」を示す', () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'playing' })}
      />,
    );
    const toggle = screen.getByTestId('bgm-toggle');
    expect(toggle.getAttribute('title')).toBe('一時停止する');
    expect(toggle.getAttribute('aria-label')).toBe('一時停止する');
    expect(screen.queryByTestId('bgm-toggle-icon-pause')).not.toBeNull();
    expect(screen.queryByTestId('bgm-toggle-icon-play')).toBeNull();
  });

  it('再生中のトグルをクリックすると bgm:stop を発火する', async () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'playing' })}
      />,
    );
    fireEvent.click(screen.getByTestId('bgm-toggle'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('bgm:stop', undefined);
    });
  });

  it('曲送りは記号ボタンで「次の曲へ」を示し、再生中のみ活性になる', () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'playing' })}
      />,
    );
    const next = screen.getByTestId('bgm-next');
    expect(next.getAttribute('title')).toBe('次の曲へ');
    expect(next.getAttribute('aria-label')).toBe('次の曲へ');
    expect(screen.queryByTestId('bgm-next-icon')).not.toBeNull();
    expect(next.hasAttribute('disabled')).toBe(false);
  });

  it('停止中・一時停止中は曲送りを無効化する', () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'stopped' })}
      />,
    );
    expect(screen.getByTestId('bgm-next').hasAttribute('disabled')).toBe(true);
    cleanup();

    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'paused' })}
      />,
    );
    expect(screen.getByTestId('bgm-next').hasAttribute('disabled')).toBe(true);
  });

  it('曲送りボタンで bgm:next を発火する', async () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'playing' })}
      />,
    );
    fireEvent.click(screen.getByTestId('bgm-next'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('bgm:next', undefined);
    });
  });

  it('曲戻しは記号ボタンで「前の曲へ」を示し、再生中のみ活性になる', () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'playing' })}
      />,
    );
    const prev = screen.getByTestId('bgm-prev');
    expect(prev.getAttribute('title')).toBe('前の曲へ');
    expect(prev.getAttribute('aria-label')).toBe('前の曲へ');
    expect(screen.queryByTestId('bgm-prev-icon')).not.toBeNull();
    expect(prev.hasAttribute('disabled')).toBe(false);
  });

  it('停止中・一時停止中は曲戻しを無効化する', () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'stopped' })}
      />,
    );
    expect(screen.getByTestId('bgm-prev').hasAttribute('disabled')).toBe(true);
    cleanup();

    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'paused' })}
      />,
    );
    expect(screen.getByTestId('bgm-prev').hasAttribute('disabled')).toBe(true);
  });

  it('曲戻しボタンで bgm:prev を発火する', async () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'playing' })}
      />,
    );
    fireEvent.click(screen.getByTestId('bgm-prev'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('bgm:prev', undefined);
    });
  });

  it('記号ボタンは 前の曲 → 再生/一時停止 → 次の曲 の順に並ぶ', () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'playing' })}
      />,
    );
    const row = Array.from(
      screen.getByTestId('bgm-prev').parentElement?.children ?? [],
    ).map((element) => element.getAttribute('data-testid'));
    expect(row).toEqual(['bgm-prev', 'bgm-toggle', 'bgm-next']);
  });

  it('曲戻しの ack 失敗もバナーへ表示する(直近操作として扱う)', async () => {
    const send = vi
      .fn()
      .mockResolvedValue(err(appError('EXTERNAL', 'librespot に接続できません')));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'playing' })}
      />,
    );
    fireEvent.click(screen.getByTestId('bgm-prev'));
    const banner = await screen.findByTestId('ack-banner-error');
    expect(banner.textContent).toContain('外部サービス');
  });

  it('ack 失敗(VALIDATION)はオペレーター向け文言を表示し内部 code を出さない', async () => {
    const send = vi
      .fn()
      .mockResolvedValue(err(appError('VALIDATION', '音量が範囲外です')));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'stopped' })}
      />,
    );
    fireEvent.click(screen.getByTestId('bgm-toggle'));
    const banner = await screen.findByTestId('ack-banner-error');
    expect(banner.textContent).toContain('入力内容に問題');
    expect(banner.textContent).not.toContain('[VALIDATION]');
    expect(banner.textContent).not.toContain('音量が範囲外です');
  });

  it('ack 失敗(EXTERNAL)はオペレーター向け文言を表示する', async () => {
    const send = vi
      .fn()
      .mockResolvedValue(err(appError('EXTERNAL', 'librespot に接続できません')));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'playing' })}
      />,
    );
    fireEvent.click(screen.getByTestId('bgm-next'));
    const banner = await screen.findByTestId('ack-banner-error');
    expect(banner.textContent).toContain('外部サービス');
    expect(banner.textContent).toContain('管理者に連絡');
  });

  it('再生中楽曲(nowPlaying)は曲名・アーティスト(、連結)・アルバムを表示する', () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({
          playbackState: 'playing',
          nowPlaying: {
            trackUri: 'spotify:track:0000000000000000000001',
            trackName: 'テスト楽曲',
            albumName: 'テストアルバム',
            artistNames: ['テスト楽団', 'テスト作曲家'],
          },
        })}
      />,
    );
    const box = screen.getByTestId('bgm-now-playing');
    expect(box.textContent).toContain('テスト楽曲');
    expect(box.textContent).toContain('テスト楽団、テスト作曲家');
    expect(box.textContent).toContain('テストアルバム');
  });

  it('nowPlaying が null のときは楽曲表示を出さない', () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'playing', nowPlaying: null })}
      />,
    );
    expect(screen.queryByTestId('bgm-now-playing')).toBeNull();
  });

  it('接続できていない(connected:false)ときは明示メッセージを表示する', () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ configured: true, connected: false })}
      />,
    );
    expect(screen.getByTestId('bgm-disconnected').textContent).toContain(
      'プレイヤーに接続できていません',
    );
    // 接続できていなくても操作自体は可能なまま(再生トグルは常時活性)。
    expect(screen.getByTestId('bgm-toggle').hasAttribute('disabled')).toBe(
      false,
    );
  });

  it('音量スライダーの連続操作は debounce され bgm:setVolume が最終値で 1 回だけ送られる', async () => {
    // 途中失敗時の fake timers 漏れを防ぐため必ず afterEach 相当で復元する
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.useFakeTimers();
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <BgmControlSection
        sendMessage={send}
        bgmPlaybackModes={undefined}
        bgmBarFrameOnly={undefined}
        bgmStatus={createStatus({ playbackState: 'playing', volumePercent: 10 })}
      />,
    );
    const slider = screen.getByTestId('bgm-volume');
    fireEvent.change(slider, { target: { value: '20' } });
    fireEvent.change(slider, { target: { value: '30' } });
    fireEvent.change(slider, { target: { value: '40' } });
    expect(slider).toHaveProperty('value', '40');
    expect(send).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('bgm:setVolume', { volumePercent: 40 });
  });

  describe('楽曲表記の枠だけ表示スイッチ', () => {
    it('枠だけ表示するスイッチをラベル名で操作でき補足を表示する', () => {
      const send = vi.fn().mockResolvedValue(ok({ applied: true }));
      render(
        <BgmControlSection
          sendMessage={send}
          bgmPlaybackModes={undefined}
          bgmBarFrameOnly={{ enabled: false }}
          bgmStatus={createStatus()}
        />,
      );
      expect(screen.getByRole('checkbox', { name: '楽曲表記の枠だけ表示する' }))
        .toBe(screen.getByTestId('bgm-bar-frame-only'));
      expect(screen.getByTestId('bgm-bar-frame-only-caption').textContent).not.toBe('');
    });

    it('replicant の購読値をチェック状態へ反映する', () => {
      const send = vi.fn().mockResolvedValue(ok({ applied: true }));
      render(
        <BgmControlSection
          sendMessage={send}
          bgmPlaybackModes={undefined}
          bgmBarFrameOnly={{ enabled: true }}
          bgmStatus={createStatus()}
        />,
      );
      const checkbox = screen.getByTestId('bgm-bar-frame-only');
      if (!(checkbox instanceof HTMLInputElement)) {
        throw new Error('チェックボックスが input ではありません');
      }
      expect(checkbox.checked).toBe(true);
    });

    it('replicant 未取得(undefined)は OFF として表示する', () => {
      const send = vi.fn().mockResolvedValue(ok({ applied: true }));
      render(
        <BgmControlSection
          sendMessage={send}
          bgmPlaybackModes={undefined}
          bgmBarFrameOnly={undefined}
          bgmStatus={createStatus()}
        />,
      );
      const checkbox = screen.getByTestId('bgm-bar-frame-only');
      if (!(checkbox instanceof HTMLInputElement)) {
        throw new Error('チェックボックスが input ではありません');
      }
      expect(checkbox.checked).toBe(false);
    });

    it('チェックすると bgm:setBarFrameOnly を enabled:true で送る', async () => {
      const send = vi.fn().mockResolvedValue(ok({ applied: true }));
      render(
        <BgmControlSection
          sendMessage={send}
          bgmPlaybackModes={undefined}
          bgmBarFrameOnly={{ enabled: false }}
          bgmStatus={createStatus()}
        />,
      );
      fireEvent.click(screen.getByTestId('bgm-bar-frame-only'));
      await waitFor(() => {
        expect(send).toHaveBeenCalledWith('bgm:setBarFrameOnly', {
          enabled: true,
        });
      });
    });

    it('チェックを外すと bgm:setBarFrameOnly を enabled:false で送る', async () => {
      const send = vi.fn().mockResolvedValue(ok({ applied: true }));
      render(
        <BgmControlSection
          sendMessage={send}
          bgmPlaybackModes={undefined}
          bgmBarFrameOnly={{ enabled: true }}
          bgmStatus={createStatus()}
        />,
      );
      fireEvent.click(screen.getByTestId('bgm-bar-frame-only'));
      await waitFor(() => {
        expect(send).toHaveBeenCalledWith('bgm:setBarFrameOnly', {
          enabled: false,
        });
      });
    });

    it('BGM 未設定(configured:false)でも操作できる', async () => {
      const send = vi.fn().mockResolvedValue(ok({ applied: true }));
      render(
        <BgmControlSection
          sendMessage={send}
          bgmPlaybackModes={undefined}
          bgmBarFrameOnly={{ enabled: false }}
          bgmStatus={createStatus({ configured: false, connected: false })}
        />,
      );
      // 未設定の案内は出したままで、枠だけスイッチは同じ Section 内に残す。
      expect(screen.queryByTestId('bgm-unconfigured')).not.toBeNull();
      const checkbox = screen.getByTestId('bgm-bar-frame-only');
      expect(checkbox.hasAttribute('disabled')).toBe(false);
      fireEvent.click(checkbox);
      await waitFor(() => {
        expect(send).toHaveBeenCalledWith('bgm:setBarFrameOnly', {
          enabled: true,
        });
      });
    });

    it('ack 失敗は既存のバナー機構へ合流して表示する', async () => {
      const send = vi
        .fn()
        .mockResolvedValue(err(appError('EXTERNAL', '書込に失敗しました')));
      render(
        <BgmControlSection
          sendMessage={send}
          bgmPlaybackModes={undefined}
          bgmBarFrameOnly={{ enabled: false }}
          bgmStatus={createStatus({ configured: false })}
        />,
      );
      fireEvent.click(screen.getByTestId('bgm-bar-frame-only'));
      const banner = await screen.findByTestId('ack-banner-error');
      expect(banner.textContent).toContain('外部サービス');
    });
  });
});
