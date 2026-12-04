
import { describe, expect, it, vi } from 'vitest';

import type { BgmBarFrameOnlyDTO } from '@/application/bgm-overlay-frame-contract';
import type { BgmPlaybackModesDTO } from '@/application/bgm-playback-read-contract';
import type {
  BgmPlayerGateway,
  BgmPlayerStatus,
} from '@/application/bgm-player-gateway';
import type { BgmTrackReasonsDTO } from '@/application/bgm-track-reason-read-contract';
import { PlayBgmTrackUseCase } from '@/application/play-bgm-track-use-case';
import { PlayBgmUseCase } from '@/application/play-bgm-use-case';
import { SetBgmTrackReasonUseCase } from '@/application/set-bgm-track-reason-use-case';
import { UpdateBgmPlaybackModeUseCase } from '@/application/update-bgm-playback-mode-use-case';
import {
  createBgmNextHandler,
  createBgmPlayHandler as bindBgmPlayHandler,
  createBgmPlayTrackHandler as bindBgmPlayTrackHandler,
  createBgmPrevHandler,
  createBgmSetBarFrameOnlyHandler,
  createBgmSetModeHandler as bindBgmSetModeHandler,
  createBgmSetTrackReasonHandler as bindBgmSetTrackReasonHandler,
  createBgmSetVolumeHandler,
  createBgmStopHandler,
} from '@/bundle/extension/handlers/bgm-handlers';
import { createAckMock, lastAckResponse } from '@/bundle/extension/test-helpers';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { NOOP_APP_METRICS } from '@/infrastructure/metrics/app-metrics';
import { createBgmPlaybackModeReplicantStore } from '@/infrastructure/replicant/bgm-playback-mode-replicant-store';
import { createBgmTrackReasonReplicantStore } from '@/infrastructure/replicant/bgm-track-reason-replicant-store';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

type BgmControlHandlerDeps =
  Parameters<typeof createBgmStopHandler>[0];

const PLAYLIST = 'spotify:playlist:xyz';

const okVoid = (): Promise<Result<void, AppError>> =>
  Promise.resolve(ok(undefined));

const status = (playbackState: BgmPlayerStatus['playbackState']): BgmPlayerStatus => ({
  playbackState,
  volumePercent: 50,
  nowPlaying: null,
});

type BgmHandlerDeps = BgmControlHandlerDeps & {
  readonly playbackModesReplicant: ReplicantValueStore<BgmPlaybackModesDTO> | undefined;
};

// vi.fn ベースの gateway。個別テストで一部メソッドを差し替える。
const makeGateway = (
  overrides: Partial<BgmPlayerGateway> = {},
): BgmPlayerGateway => ({
  play: vi.fn(okVoid),
  playFrom: vi.fn(okVoid),
  resume: vi.fn(okVoid),
  pause: vi.fn(okVoid),
  next: vi.fn(okVoid),
  previous: vi.fn(okVoid),
  setRepeat: vi.fn(okVoid),
  setShuffle: vi.fn(okVoid),
  setVolume: vi.fn(okVoid),
  fetchStatus: vi.fn(() => Promise.resolve(ok(status('playing')))),
  ...overrides,
});

// ack response(unknown)を as を使わず構造的に読み取る。
const readAck = (
  spy: ReturnType<typeof vi.fn>,
): { readonly ok: boolean; readonly code?: string; readonly applied?: boolean } => {
  const resp = lastAckResponse(spy);
  if (typeof resp !== 'object' || resp === null || !('success' in resp)) {
    throw new Error('ack response が Result 形状ではありません');
  }
  if (resp.success === true) {
    const data: unknown = 'data' in resp ? resp.data : undefined;
    const applied =
      typeof data === 'object' &&
      data !== null &&
      'applied' in data &&
      typeof data.applied === 'boolean'
        ? data.applied
        : undefined;
    return { ok: true, ...(applied === undefined ? {} : { applied }) };
  }
  const error: unknown = 'error' in resp ? resp.error : undefined;
  const code =
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
      ? error.code
      : undefined;
  return { ok: false, ...(code === undefined ? {} : { code }) };
};

describe('bgm handlers', () => {
  describe.each(['repeat', 'shuffle'] as const)('%s 設定', (mode) => {
    it.each(['playing', 'paused'] as const)('%s 中は適用後に保存する', async (state) => {
      const rep = { value: { repeat: true, shuffle: true } };
      const setter = vi.fn(() => {
        expect(rep.value).toEqual({ repeat: true, shuffle: true });
        return okVoid();
      });
      const gateway = makeGateway({
        fetchStatus: vi.fn(() => Promise.resolve(ok(status(state)))),
        ...(mode === 'repeat' ? { setRepeat: setter } : { setShuffle: setter }),
      });
      const ack = createAckMock();
      await createBgmSetModeHandler(
        {
          errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
          gateway,
          playlistUri: PLAYLIST,
          playbackModesReplicant: rep,
        },
        mode,
      )({ enabled: false }, ack.ack);
      expect(mode === 'repeat' ? gateway.setRepeat : gateway.setShuffle).toHaveBeenCalledWith(false);
      expect(mode === 'repeat' ? gateway.setShuffle : gateway.setRepeat).not.toHaveBeenCalled();
      expectGatewayCallsInOrder(vi.mocked(gateway.fetchStatus), setter);
      expect(rep.value).toEqual({ repeat: mode !== 'repeat', shuffle: mode !== 'shuffle' });
      expect(readAck(ack.spy).ok).toBe(true);
    });
    it('停止中は保存のみ行い、不正値は拒否する', async () => {
      const rep = { value: { repeat: true, shuffle: true } };
      const gateway = makeGateway({ fetchStatus: vi.fn(() => Promise.resolve(ok(status('stopped')))) });
      const handler = createBgmSetModeHandler(
        {
          errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
          gateway,
          playlistUri: PLAYLIST,
          playbackModesReplicant: rep,
        },
        mode,
      );
      const ack = createAckMock();
      await handler({ enabled: false }, ack.ack);
      expect(gateway.setRepeat).not.toHaveBeenCalled();
      expect(gateway.setShuffle).not.toHaveBeenCalled();
      expect(rep.value[mode]).toBe(false);
      const invalidAck = createAckMock();
      await handler({ enabled: 'false' }, invalidAck.ack);
      expect(readAck(invalidAck.spy).code).toBe('VALIDATION');
    });
    it.each([
      [null, '設定はオブジェクトで指定してください'],
      [{}, 'enabled は真偽値で指定してください'],
      [{ enabled: 'false' }, 'enabled は真偽値で指定してください'],
    ])('不正な設定には日本語のエラーを返す', async (payload, message) => {
      const gateway = makeGateway();
      const ack = createAckMock();
      const handler = createBgmSetModeHandler(
        {
        playbackModesReplicant: undefined,
          errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
          gateway,
          playlistUri: PLAYLIST,
        },
        mode,
      );
      await handler(payload, ack.ack);
      expect(lastAckResponse(ack.spy)).toMatchObject({
        success: false,
        error: { code: 'VALIDATION', message },
      });
      expect(gateway.fetchStatus).not.toHaveBeenCalled();
    });
    it('プレイヤーへの適用が失敗したら保存しない', async () => {
      const rep = { value: { repeat: true, shuffle: true } };
      const failure = vi.fn(() => Promise.resolve(err(appError('EXTERNAL', '失敗'))));
      const gateway = makeGateway(mode === 'repeat' ? { setRepeat: failure } : { setShuffle: failure });
      const ack = createAckMock();
      await createBgmSetModeHandler(
        {
          errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
          gateway,
          playlistUri: PLAYLIST,
          playbackModesReplicant: rep,
        },
        mode,
      )({ enabled: false }, ack.ack);
      expect(mode === 'repeat' ? gateway.setRepeat : gateway.setShuffle).toHaveBeenCalledWith(false);
      expect(mode === 'repeat' ? gateway.setShuffle : gateway.setRepeat).not.toHaveBeenCalled();
      expect(rep.value).toEqual({ repeat: true, shuffle: true });
      expect(readAck(ack.spy).code).toBe('EXTERNAL');
    });
  });

  it('再生開始と指定曲再生に保存済み設定を渡す', async () => {
    const gateway = makeGateway({ fetchStatus: vi.fn(() => Promise.resolve(ok(status('stopped')))) });
    const playbackModesReplicant = { value: { repeat: false, shuffle: true } };
    const deps = {
      errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
      gateway, playlistUri: PLAYLIST, playbackModesReplicant,
    };
    await createBgmPlayHandler(deps)({}, createAckMock().ack);
    await createBgmPlayTrackHandler(deps)({ trackUri: 'spotify:track:abc' }, createAckMock().ack);
    expect(gateway.play).toHaveBeenCalledWith(PLAYLIST, { repeat: false, shuffle: true });
    expect(gateway.playFrom).toHaveBeenCalledWith(PLAYLIST, 'spotify:track:abc', { repeat: false, shuffle: true });
  });

  describe('BGM 未設定(playlistUri 不在)', () => {
    it('全 handler が VALIDATION を返す', async () => {
      const gateway = makeGateway();
      const handlers = [
        createBgmPlayHandler({
        playbackModesReplicant: undefined, errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS, gateway }),
        createBgmStopHandler({ errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS, gateway }),
        createBgmNextHandler({ errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS, gateway }),
        createBgmPrevHandler({ errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS, gateway }),
        createBgmPlayTrackHandler({
        playbackModesReplicant: undefined, errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS, gateway }),
        createBgmSetVolumeHandler({ errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS, gateway }),
      ];

      for (const handler of handlers) {
        const ack = createAckMock();
        await handler({ volumePercent: 50 }, ack.ack);
        const result = readAck(ack.spy);
        expect(result.ok).toBe(false);
        expect(result.code).toBe('VALIDATION');
      }
      // 未設定は gateway に触れない(他機能への波及・無駄な外部呼出を避ける)。
      expect(gateway.fetchStatus).not.toHaveBeenCalled();
      expect(gateway.play).not.toHaveBeenCalled();
      expect(gateway.previous).not.toHaveBeenCalled();
      expect(gateway.playFrom).not.toHaveBeenCalled();
    });
  });

  describe('bgm:play', () => {
    it('ライブ状態が paused なら resume を呼び play は呼ばない', async () => {
      const gateway = makeGateway({
        fetchStatus: vi.fn(() => Promise.resolve(ok(status('paused')))),
      });
      const handler = createBgmPlayHandler({
        playbackModesReplicant: undefined,
        errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS, gateway, playlistUri: PLAYLIST,
      });
      const ack = createAckMock();

      await handler({}, ack.ack);

      expect(gateway.fetchStatus).toHaveBeenCalledOnce();
      expectGatewayCallsInOrder(vi.mocked(gateway.fetchStatus), vi.mocked(gateway.resume));
      expect(gateway.resume).toHaveBeenCalledTimes(1);
      expect(gateway.play).not.toHaveBeenCalled();
      expect(readAck(ack.spy)).toEqual({ ok: true, applied: true });
    });

    it('ライブ状態が playing なら play(uri) を呼ぶ(resume は呼ばない)', async () => {
      const gateway = makeGateway({
        fetchStatus: vi.fn(() => Promise.resolve(ok(status('playing')))),
      });
      const handler = createBgmPlayHandler({
        playbackModesReplicant: undefined,
        errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS, gateway, playlistUri: PLAYLIST,
      });
      const ack = createAckMock();

      await handler({}, ack.ack);

      expect(gateway.play).toHaveBeenCalledWith(PLAYLIST, { repeat: true, shuffle: true });
      expect(gateway.resume).not.toHaveBeenCalled();
    });

    it('paused だが resume が失敗したら play(uri) へフォールバックする', async () => {
      const gateway = makeGateway({
        fetchStatus: vi.fn(() => Promise.resolve(ok(status('paused')))),
        resume: vi.fn(() => Promise.resolve(err(appError('EXTERNAL', 'resume 失敗')))),
      });
      const handler = createBgmPlayHandler({
        playbackModesReplicant: undefined,
        errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS, gateway, playlistUri: PLAYLIST,
      });
      const ack = createAckMock();

      await handler({}, ack.ack);

      expect(gateway.fetchStatus).toHaveBeenCalledOnce();
      expectGatewayCallsInOrder(vi.mocked(gateway.fetchStatus), vi.mocked(gateway.resume));
      expect(gateway.resume).toHaveBeenCalledTimes(1);
      expect(gateway.play).toHaveBeenCalledWith(PLAYLIST, { repeat: true, shuffle: true });
      expectGatewayCallsInOrder(vi.mocked(gateway.resume), vi.mocked(gateway.play));
      expect(readAck(ack.spy)).toEqual({ ok: true, applied: true });
    });

    it('fetchStatus が失敗したらそのエラーを ack へ透過する', async () => {
      const gateway = makeGateway({
        fetchStatus: vi.fn(() =>
          Promise.resolve(err(appError('EXTERNAL', '状態取得失敗'))),
        ),
      });
      const handler = createBgmPlayHandler({
        playbackModesReplicant: undefined,
        errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS, gateway, playlistUri: PLAYLIST,
      });
      const ack = createAckMock();

      await handler({}, ack.ack);

      expect(readAck(ack.spy)).toEqual({ ok: false, code: 'EXTERNAL' });
      expect(gateway.play).not.toHaveBeenCalled();
    });
  });

  describe('bgm:stop / bgm:next', () => {
    it('stop は pause を呼ぶ(再生位置保持)', async () => {
      const gateway = makeGateway();
      const handler = createBgmStopHandler({
        errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS, gateway, playlistUri: PLAYLIST,
      });
      const ack = createAckMock();

      await handler({}, ack.ack);

      expect(gateway.pause).toHaveBeenCalledTimes(1);
      expect(readAck(ack.spy)).toEqual({ ok: true, applied: true });
    });

    it('next は next を呼ぶ', async () => {
      const gateway = makeGateway();
      const handler = createBgmNextHandler({
        errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS, gateway, playlistUri: PLAYLIST,
      });
      const ack = createAckMock();

      await handler({}, ack.ack);

      expect(gateway.next).toHaveBeenCalledTimes(1);
    });
  });

  describe('bgm:prev', () => {
    it('previous を呼ぶ(ペイロードは見ない)', async () => {
      const gateway = makeGateway();
      const handler = createBgmPrevHandler({
        errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS, gateway, playlistUri: PLAYLIST,
      });
      const ack = createAckMock();

      await handler(undefined, ack.ack);

      expect(gateway.previous).toHaveBeenCalledTimes(1);
      expect(readAck(ack.spy)).toEqual({ ok: true, applied: true });
    });

    it('previous の失敗はそのエラーを ack へ透過する', async () => {
      const gateway = makeGateway({
        previous: vi.fn(() =>
          Promise.resolve(err(appError('EXTERNAL', '前の曲へスキップ失敗'))),
        ),
      });
      const handler = createBgmPrevHandler({
        errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS, gateway, playlistUri: PLAYLIST,
      });
      const ack = createAckMock();

      await handler(undefined, ack.ack);

      expect(readAck(ack.spy)).toEqual({ ok: false, code: 'EXTERNAL' });
    });
  });

  describe('bgm:playTrack', () => {
    it('設定済みプレイリストを文脈にして playFrom(playlistUri, trackUri) を呼ぶ', async () => {
      const gateway = makeGateway();
      const handler = createBgmPlayTrackHandler({
        playbackModesReplicant: undefined,
        errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
        gateway,
        playlistUri: PLAYLIST,
      });
      const ack = createAckMock();

      await handler(
        { trackUri: 'spotify:track:0000000000000000000002' },
        ack.ack,
      );

      expect(gateway.playFrom).toHaveBeenCalledWith(
        PLAYLIST,
        'spotify:track:0000000000000000000002',
        { repeat: true, shuffle: true },
      );
      expect(readAck(ack.spy)).toEqual({ ok: true, applied: true });
    });

    it.each([
      { label: '空文字', payload: { trackUri: '' } },
      { label: 'track 以外の URI', payload: { trackUri: 'spotify:album:xyz' } },
      { label: 'trackUri 不在', payload: {} },
      { label: '文字列以外', payload: { trackUri: 42 } },
    ])('$label は VALIDATION を返し gateway を呼ばない', async ({ payload }) => {
      const gateway = makeGateway();
      const handler = createBgmPlayTrackHandler({
        playbackModesReplicant: undefined,
        errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
        gateway,
        playlistUri: PLAYLIST,
      });
      const ack = createAckMock();

      await handler(payload, ack.ack);

      expect(readAck(ack.spy)).toEqual({ ok: false, code: 'VALIDATION' });
      expect(gateway.playFrom).not.toHaveBeenCalled();
    });

    it('playFrom の失敗はそのエラーを ack へ透過する', async () => {
      const gateway = makeGateway({
        playFrom: vi.fn(() =>
          Promise.resolve(err(appError('EXTERNAL', '指定曲の再生開始失敗'))),
        ),
      });
      const handler = createBgmPlayTrackHandler({
        playbackModesReplicant: undefined,
        errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
        gateway,
        playlistUri: PLAYLIST,
      });
      const ack = createAckMock();

      await handler(
        { trackUri: 'spotify:track:0000000000000000000002' },
        ack.ack,
      );

      expect(readAck(ack.spy)).toEqual({ ok: false, code: 'EXTERNAL' });
    });
  });

  describe('bgm:setVolume', () => {
    it('整数 0..100 の volumePercent を gateway.setVolume へ渡す', async () => {
      const gateway = makeGateway();
      const handler = createBgmSetVolumeHandler({
        errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
        gateway,
        playlistUri: PLAYLIST,
      });
      const ack = createAckMock();

      await handler({ volumePercent: 30 }, ack.ack);

      expect(gateway.setVolume).toHaveBeenCalledWith(30);
      expect(readAck(ack.spy)).toEqual({ ok: true, applied: true });
    });

    it('範囲外(101)は VALIDATION を返し gateway を呼ばない', async () => {
      const gateway = makeGateway();
      const handler = createBgmSetVolumeHandler({
        errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
        gateway,
        playlistUri: PLAYLIST,
      });
      const ack = createAckMock();

      await handler({ volumePercent: 101 }, ack.ack);

      expect(readAck(ack.spy)).toEqual({ ok: false, code: 'VALIDATION' });
      expect(gateway.setVolume).not.toHaveBeenCalled();
    });

    it('非整数は VALIDATION を返す', async () => {
      const gateway = makeGateway();
      const handler = createBgmSetVolumeHandler({
        errorReporter: NOOP_ERROR_REPORTER, metrics: NOOP_APP_METRICS,
        gateway,
        playlistUri: PLAYLIST,
      });
      const ack = createAckMock();

      await handler({ volumePercent: 30.5 }, ack.ack);

      expect(readAck(ack.spy)).toEqual({ ok: false, code: 'VALIDATION' });
    });
  });

  describe('bgm:setBarFrameOnly', () => {
    const makeReplicant = (
      initial?: BgmBarFrameOnlyDTO,
    ): ReplicantValueStore<BgmBarFrameOnlyDTO> => ({ value: initial });

    it('enabled:true を replicant へ書き込み applied:true を ack する', async () => {
      const replicant = makeReplicant({ enabled: false });
      const handler = createBgmSetBarFrameOnlyHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        bgmBarFrameOnlyReplicant: replicant,
      });
      const ack = createAckMock();

      await handler({ enabled: true }, ack.ack);

      expect(replicant.value).toEqual({ enabled: true });
      expect(readAck(ack.spy)).toEqual({ ok: true, applied: true });
    });

    it('enabled:false を replicant へ書き込む', async () => {
      const replicant = makeReplicant({ enabled: true });
      const handler = createBgmSetBarFrameOnlyHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        bgmBarFrameOnlyReplicant: replicant,
      });
      const ack = createAckMock();

      await handler({ enabled: false }, ack.ack);

      expect(replicant.value).toEqual({ enabled: false });
      expect(readAck(ack.spy)).toEqual({ ok: true, applied: true });
    });

    it.each([
      { label: 'enabled 不在', payload: {} },
      { label: 'boolean 以外', payload: { enabled: 'on' } },
      { label: 'payload が undefined', payload: undefined },
    ])('$label は VALIDATION を返し replicant を書き換えない', async ({ payload }) => {
      const replicant = makeReplicant({ enabled: false });
      const handler = createBgmSetBarFrameOnlyHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        bgmBarFrameOnlyReplicant: replicant,
      });
      const ack = createAckMock();

      await handler(payload, ack.ack);

      expect(readAck(ack.spy)).toEqual({ ok: false, code: 'VALIDATION' });
      expect(replicant.value).toEqual({ enabled: false });
    });

    it('BGM 未設定(gateway/playlistUri に一切依存しない)でも常時動作する', async () => {
      // このスイッチは Spotify 経路が死んでいるときにこそ使うため、未設定エラーにしてはならない。
      const replicant = makeReplicant();
      const handler = createBgmSetBarFrameOnlyHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        bgmBarFrameOnlyReplicant: replicant,
      });
      const ack = createAckMock();

      await handler({ enabled: true }, ack.ack);

      expect(replicant.value).toEqual({ enabled: true });
      expect(readAck(ack.spy)).toEqual({ ok: true, applied: true });
    });

    it('Replicant 書込が例外を投げたら EXTERNAL を ack する', async () => {
      const failing: ReplicantValueStore<BgmBarFrameOnlyDTO> = {
        get value(): BgmBarFrameOnlyDTO | undefined {
          return { enabled: false };
        },
        set value(_next: BgmBarFrameOnlyDTO | undefined) {
          throw new Error('Replicant 書込失敗');
        },
      };
      const warn = vi.fn();
      const handler = createBgmSetBarFrameOnlyHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        bgmBarFrameOnlyReplicant: failing,
        logger: { warn },
      });
      const ack = createAckMock();

      await handler({ enabled: true }, ack.ack);

      expect(readAck(ack.spy)).toEqual({ ok: false, code: 'EXTERNAL' });
      expect(warn).toHaveBeenCalledTimes(1);
    });
  });

  describe('bgm:setTrackReason', () => {
    const makeReplicant = (
      initial: BgmTrackReasonsDTO = { entries: [] },
    ): ReplicantValueStore<BgmTrackReasonsDTO> => ({ value: initial });

    it('新しい理由を追加する', async () => {
      const replicant = makeReplicant();
      const handler = createBgmSetTrackReasonHandler(
        {
          errorReporter: NOOP_ERROR_REPORTER,
          bgmTrackReasonsReplicant: replicant,
        },
      );
      const ack = createAckMock();
      await handler({ trackUri: 'spotify:track:a', reason: ' opening ' }, ack.ack);
      expect(replicant.value).toEqual({ entries: [{ trackUri: 'spotify:track:a', reason: 'opening' }] });
      expect(readAck(ack.spy)).toEqual({ ok: true, applied: true });
    });

    it('同じ曲の理由を置き換え、他の項目は維持する', async () => {
      const replicant = makeReplicant({ entries: [
        { trackUri: 'spotify:track:a', reason: 'old' },
        { trackUri: 'spotify:track:b', reason: 'keep' },
      ] });
      const handler = createBgmSetTrackReasonHandler(
        {
          errorReporter: NOOP_ERROR_REPORTER,
          bgmTrackReasonsReplicant: replicant,
        },
      );
      await handler({ trackUri: 'spotify:track:a', reason: 'new' });
      expect(replicant.value?.entries).toEqual([
        { trackUri: 'spotify:track:a', reason: 'new' },
        { trackUri: 'spotify:track:b', reason: 'keep' },
      ]);
    });

    it.each(['', '  \t'])('空理由は該当項目を削除する (%j)', async (reason) => {
      const replicant = makeReplicant({ entries: [{ trackUri: 'spotify:track:a', reason: 'old' }] });
      const handler = createBgmSetTrackReasonHandler(
        {
          errorReporter: NOOP_ERROR_REPORTER,
          bgmTrackReasonsReplicant: replicant,
        },
      );
      await handler({ trackUri: 'spotify:track:a', reason });
      expect(replicant.value).toEqual({ entries: [] });
    });

    it('存在しない項目の削除は値を保ったまま成功 ack する', async () => {
      const initial = { entries: [{ trackUri: 'spotify:track:a', reason: 'keep' }] };
      const replicant = makeReplicant(initial);
      const handler = createBgmSetTrackReasonHandler(
        {
          errorReporter: NOOP_ERROR_REPORTER,
          bgmTrackReasonsReplicant: replicant,
        },
      );
      const ack = createAckMock();
      await handler({ trackUri: 'spotify:track:absent', reason: ' ' }, ack.ack);
      expect(replicant.value).toBe(initial);
      expect(readAck(ack.spy)).toEqual({ ok: true, applied: true });
    });

    it.each([
      { payload: null, message: '選曲理由の入力が不正です' },
      { payload: {}, message: '曲の URI が不正です' },
      { payload: { trackUri: '', reason: '理由' }, message: '曲の URI が不正です' },
      { payload: { trackUri: 'spotify:album:a', reason: 'x' }, message: '曲の URI が不正です' },
      { payload: { trackUri: 'spotify:track:a' }, message: '選曲理由は文字列で指定してください' },
      { payload: { trackUri: 'spotify:track:a', reason: 1 }, message: '選曲理由は文字列で指定してください' },
    ])('不正 payload を日本語の VALIDATION とする', async ({ payload, message }) => {
      const replicant = makeReplicant();
      const handler = createBgmSetTrackReasonHandler(
        {
          errorReporter: NOOP_ERROR_REPORTER,
          bgmTrackReasonsReplicant: replicant,
        },
      );
      const ack = createAckMock();
      await handler(payload, ack.ack);
      expect(readAck(ack.spy)).toEqual({ ok: false, code: 'VALIDATION' });
      expect(lastAckResponse(ack.spy)).toMatchObject({ success: false, error: { message } });
      expect(replicant.value).toEqual({ entries: [] });
    });

    it('書込値は以前の値と別オブジェクトにする', async () => {
      const initial = { entries: [{ trackUri: 'spotify:track:a', reason: 'old' }] };
      const replicant = makeReplicant(initial);
      const handler = createBgmSetTrackReasonHandler(
        {
          errorReporter: NOOP_ERROR_REPORTER,
          bgmTrackReasonsReplicant: replicant,
        },
      );
      await handler({ trackUri: 'spotify:track:b', reason: 'new' });
      expect(replicant.value).not.toBe(initial);
    });

    it('書込例外は EXTERNAL ack と warn を返す', async () => {
      const failing: ReplicantValueStore<BgmTrackReasonsDTO> = {
        get value(): BgmTrackReasonsDTO | undefined { return { entries: [] }; },
        set value(_next: BgmTrackReasonsDTO | undefined) { throw new Error('write failed'); },
      };
      const warn = vi.fn();
      const handler = createBgmSetTrackReasonHandler(
        {
          errorReporter: NOOP_ERROR_REPORTER,
          bgmTrackReasonsReplicant: failing,
          logger: { warn },
        },
      );
      const ack = createAckMock();
      await handler({ trackUri: 'spotify:track:a', reason: 'new' }, ack.ack);
      expect(readAck(ack.spy)).toEqual({ ok: false, code: 'EXTERNAL' });
      expect(warn).toHaveBeenCalledTimes(1);
    });
  });
});

const createBgmPlayHandler = (deps: BgmHandlerDeps): ReturnType<typeof bindBgmPlayHandler> => bindBgmPlayHandler({
  errorReporter: deps.errorReporter, metrics: deps.metrics,
  playBgmUseCase: new PlayBgmUseCase({ gateway: deps.gateway, playlistUri: deps.playlistUri,
    playbackModes: createBgmPlaybackModeReplicantStore(deps.playbackModesReplicant) }),
});
const createBgmSetModeHandler = (
  deps: BgmHandlerDeps, mode: 'repeat' | 'shuffle',
): ReturnType<typeof bindBgmSetModeHandler> => bindBgmSetModeHandler({
  errorReporter: deps.errorReporter,
  updateBgmPlaybackModeUseCase: new UpdateBgmPlaybackModeUseCase({
    gateway: deps.gateway, playlistUri: deps.playlistUri,
    playbackModes: createBgmPlaybackModeReplicantStore(deps.playbackModesReplicant),
  }),
}, mode);
const createBgmSetTrackReasonHandler = (deps: ErrorReportingDeps & {
  readonly bgmTrackReasonsReplicant: ReplicantValueStore<BgmTrackReasonsDTO>;
  readonly logger?: { readonly warn: (message: string) => void };
}): ReturnType<typeof bindBgmSetTrackReasonHandler> => bindBgmSetTrackReasonHandler({
  errorReporter: deps.errorReporter,
  ...(deps.logger === undefined ? {} : { logger: deps.logger }),
  setBgmTrackReasonUseCase: new SetBgmTrackReasonUseCase(
    createBgmTrackReasonReplicantStore(deps.bgmTrackReasonsReplicant),
  ),
});

type GatewayCallObservation = { readonly mock: { readonly invocationCallOrder: readonly number[] } };

const expectGatewayCallsInOrder = (first: GatewayCallObservation, second: GatewayCallObservation): void => {
  const firstOrder = first.mock.invocationCallOrder[0];
  const secondOrder = second.mock.invocationCallOrder[0];
  if (firstOrder === undefined || secondOrder === undefined) throw new Error('Gateway が呼び出されていません');
  expect(firstOrder).toBeLessThan(secondOrder);
};

const createBgmPlayTrackHandler = (deps: BgmHandlerDeps): ReturnType<typeof bindBgmPlayTrackHandler> =>
  bindBgmPlayTrackHandler({
    errorReporter: deps.errorReporter, metrics: deps.metrics, playlistUri: deps.playlistUri,
    playBgmTrackUseCase: new PlayBgmTrackUseCase({
      gateway: deps.gateway, playlistUri: deps.playlistUri,
      playbackModes: createBgmPlaybackModeReplicantStore(deps.playbackModesReplicant),
    }),
  });
