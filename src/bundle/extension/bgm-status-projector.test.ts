import { describe, expect, it, vi } from 'vitest';

import type { BgmStatusDTO } from '@/application/bgm-playback-read-contract';
import type { BgmPlayerGateway, BgmPlayerStatus } from '@/application/bgm-player-gateway';
import type { BgmStatusChange } from '@/application/bgm-status-change';
import { createBgmStatusProjector } from '@/bundle/extension/bgm-status-projector';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import { appError } from '@/domain/shared/app-error';
import { err, ok } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import { NOOP_APP_METRICS } from '@/infrastructure/metrics/app-metrics';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

// NodeCG server 相当の fixture。value setter は代入値を new Proxy(next, {}) でラップして保持する
// (素 object の fake は NodeCG server の実態と乖離して bug を素通しするため必須)。
// 併せて書込履歴(Proxy でラップする前の生値)を記録し、「常に新規オブジェクト代入(参照が毎回変わる)」を検証する。
const buildFixture = (): {
  readonly replicant: ReplicantValueStore<BgmStatusDTO>;
  readonly writes: () => readonly (BgmStatusDTO | undefined)[];
} => {
  const currentRef: MutableRef<BgmStatusDTO | undefined> = { current: undefined };
  const writesRef: MutableRef<readonly (BgmStatusDTO | undefined)[]> = {
    current: [],
  };
  const replicant: ReplicantValueStore<BgmStatusDTO> = {
    get value(): BgmStatusDTO | undefined {
      return currentRef.current;
    },
    set value(next: BgmStatusDTO | undefined) {
      // eslint-disable-next-line functional/immutable-data -- test fixture: 書込履歴の記録(参照検証用)
      writesRef.current = [...writesRef.current, next];
      // eslint-disable-next-line functional/immutable-data -- test fixture: NodeCG server の Proxy ラップを模す
      currentRef.current = next === undefined ? undefined : new Proxy(next, {});
    },
  };
  return { replicant, writes: (): readonly (BgmStatusDTO | undefined)[] => writesRef.current };
};

const createMockTrack = (
  overrides: Partial<NonNullable<BgmPlayerStatus['nowPlaying']>> = {},
): NonNullable<BgmPlayerStatus['nowPlaying']> => ({
  trackUri: 'spotify:track:snapshot',
  trackName: '取得した曲',
  albumName: 'アルバム',
  artistNames: ['アーティスト'],
  ...overrides,
});

const createMockStatus = (overrides: Partial<BgmPlayerStatus> = {}): BgmPlayerStatus => ({
  playbackState: 'stopped',
  volumePercent: 40,
  nowPlaying: createMockTrack(),
  ...overrides,
});

const createSynchronizationFixture = (): ReturnType<typeof buildFixture> & {
  readonly projector: ReturnType<typeof createBgmStatusProjector>;
  readonly observePlayback: ReturnType<typeof vi.fn>;
  readonly recordTrackChange: ReturnType<typeof vi.fn>;
} => {
  const fixture = buildFixture();
  const observePlayback = vi.fn();
  const recordTrackChange = vi.fn();
  const projector = createBgmStatusProjector({
    errorReporter: NOOP_ERROR_REPORTER,
    metrics: { ...NOOP_APP_METRICS, observePlayback, recordTrackChange },
    bgmStatusReplicant: fixture.replicant,
    streamPort: 9091,
  });
  projector.start();
  return { ...fixture, projector, observePlayback, recordTrackChange };
};

describe('createBgmStatusProjector', () => {
  it('start() は configured:true・connected:false・stopped・null・0・streamPort を発行する', () => {
    const fixture = buildFixture();
    const projector = createBgmStatusProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
      bgmStatusReplicant: fixture.replicant,
      streamPort: 9091,
    });

    projector.start();

    expect(fixture.replicant.value).toEqual({
      configured: true,
      connected: false,
      playbackState: 'stopped',
      nowPlaying: null,
      volumePercent: 0,
      streamPort: 9091,
    });
  });

  describe('イベント写像', () => {
    it('再生状態の変更を発行する', () => {
      const fixture = buildFixture();
      const projector = createBgmStatusProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        bgmStatusReplicant: fixture.replicant,
        streamPort: 9091,
      });
      projector.start();

      projector.handleEvent({ playbackState: 'playing' });
      expect(fixture.replicant.value?.playbackState).toBe('playing');
      projector.handleEvent({ playbackState: 'stopped' });
      projector.handleEvent({ playbackState: 'playing' });
      expect(fixture.replicant.value?.playbackState).toBe('playing');
    });

    it('一時停止と停止の変更を発行する', () => {
      const fixture = buildFixture();
      const projector = createBgmStatusProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        bgmStatusReplicant: fixture.replicant,
        streamPort: 9091,
      });
      projector.start();

      projector.handleEvent({ playbackState: 'paused' });
      expect(fixture.replicant.value?.playbackState).toBe('paused');
      projector.handleEvent({ playbackState: 'stopped' });
      expect(fixture.replicant.value?.playbackState).toBe('stopped');
      projector.handleEvent({ playbackState: 'playing' });
      projector.handleEvent({ playbackState: 'stopped' });
      expect(fixture.replicant.value?.playbackState).toBe('stopped');
    });

    it('metadata は nowPlaying を更新する', () => {
      const fixture = buildFixture();
      const projector = createBgmStatusProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        bgmStatusReplicant: fixture.replicant,
        streamPort: 9091,
      });
      projector.start();

      projector.handleEvent({
        nowPlaying: {
          trackUri: 'spotify:track:0000000000000000000001',
          trackName: 'Song B',
          albumName: 'Album B',
          artistNames: ['Artist X'],
        },
      });

      expect(fixture.replicant.value?.nowPlaying).toEqual({
        trackUri: 'spotify:track:0000000000000000000001',
        trackName: 'Song B',
        albumName: 'Album B',
        artistNames: ['Artist X'],
      });
    });

    it('正規化した音量の変更を発行する', () => {
      const fixture = buildFixture();
      const projector = createBgmStatusProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        bgmStatusReplicant: fixture.replicant,
        streamPort: 9091,
      });
      projector.start();

      // 33 / 64 * 100 = 51.5625 → 52。
      projector.handleEvent({ volumePercent: 52 });

      expect(fixture.replicant.value?.volumePercent).toBe(52);
      expect(Number.isInteger(fixture.replicant.value?.volumePercent)).toBe(true);
    });

    it('ゼロ音量の変更を発行する', () => {
      const fixture = buildFixture();
      const projector = createBgmStatusProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        metrics: NOOP_APP_METRICS,
        bgmStatusReplicant: fixture.replicant,
        streamPort: 9091,
      });
      projector.start();

      projector.handleEvent({ volumePercent: 40 });
      projector.handleEvent({ volumePercent: 0 });

      expect(fixture.replicant.value?.volumePercent).toBe(0);
    });
  });

  it('setConnected(false) で connected:false・(true) で復帰する', () => {
    const fixture = buildFixture();
    const projector = createBgmStatusProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
      bgmStatusReplicant: fixture.replicant,
      streamPort: 9091,
    });
    projector.start();

    projector.setConnected(false);
    expect(fixture.replicant.value?.connected).toBe(false);
    projector.setConnected(true);
    expect(fixture.replicant.value?.connected).toBe(true);
  });

  it('取得した再生状態・音量・楽曲を同期し構成値を保持する', async () => {
    const fixture = buildFixture();
    const projector = createBgmStatusProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
      bgmStatusReplicant: fixture.replicant,
      streamPort: 9091,
    });
    projector.start();

    const status: BgmPlayerStatus = {
      playbackState: 'playing',
      volumePercent: 42,
      nowPlaying: {
        trackUri: 'spotify:track:0000000000000000000001',
        trackName: 'S',
        albumName: 'A',
        artistNames: ['X'],
      },
    };
    const before = fixture.replicant.value;
    await projector.synchronize(() => Promise.resolve(ok(status)));

    expect(fixture.replicant.value?.playbackState).toBe('playing');
    expect(fixture.replicant.value?.volumePercent).toBe(42);
    expect(fixture.replicant.value?.nowPlaying).toEqual({
      trackUri: 'spotify:track:0000000000000000000001',
      trackName: 'S',
      albumName: 'A',
      artistNames: ['X'],
    });
    // streamPort/configured は保持される。
    expect(fixture.replicant.value?.configured).toBe(true);
    expect(fixture.replicant.value?.streamPort).toBe(9091);
    expect(fixture.replicant.value).not.toBe(before);
    expect(fixture.replicant.value?.nowPlaying).not.toBe(status.nowPlaying);
  });

  describe('取得とイベントの順序', () => {
    it.each<{
      readonly field: string;
      readonly event: BgmStatusChange;
      readonly expected: BgmPlayerStatus;
    }>([
      {
        field: '再生状態', event: { playbackState: 'playing' },
        expected: createMockStatus({ playbackState: 'playing' }),
      },
      {
        field: '音量', event: { volumePercent: 0 },
        expected: createMockStatus({ volumePercent: 0 }),
      },
      {
        field: '楽曲', event: { nowPlaying: createMockTrack({ trackUri: 'spotify:track:event' }) },
        expected: createMockStatus({ nowPlaying: createMockTrack({ trackUri: 'spotify:track:event' }) }),
      },
    ])('取得中に届いた $field を保持し他の項目は取得値を採用する', async ({ event, expected }) => {
      const { projector, replicant } = createSynchronizationFixture();
      const pending = Promise.withResolvers<Awaited<ReturnType<BgmPlayerGateway['fetchStatus']>>>();

      const synchronization = projector.synchronize(() => pending.promise);
      projector.handleEvent(event);
      pending.resolve(ok(createMockStatus()));
      await synchronization;

      expect(replicant.value).toMatchObject(expected);
    });

    it('取得中の再生イベントを保持し音量と曲は取得値を採用して実際の再生状態を計測する', async () => {
      const { projector, replicant, observePlayback, recordTrackChange } = createSynchronizationFixture();
      projector.handleEvent({ volumePercent: 10 });
      const pending = Promise.withResolvers<Awaited<ReturnType<BgmPlayerGateway['fetchStatus']>>>();

      const synchronization = projector.synchronize(() => pending.promise);
      projector.handleEvent({ playbackState: 'playing' });
      pending.resolve(ok(createMockStatus()));
      await synchronization;

      expect(replicant.value).toMatchObject(createMockStatus({ playbackState: 'playing' }));
      expect(observePlayback.mock.calls).toEqual([['playing'], ['playing']]);
      expect(recordTrackChange).toHaveBeenCalledOnce();
    });

    it.each(['先', '後'] as const)('古い取得が%sに完了しても最新の要求だけを採用する', async (order) => {
      const { projector, replicant, writes, observePlayback, recordTrackChange } = createSynchronizationFixture();
      const older = Promise.withResolvers<Awaited<ReturnType<BgmPlayerGateway['fetchStatus']>>>();
      const newer = Promise.withResolvers<Awaited<ReturnType<BgmPlayerGateway['fetchStatus']>>>();
      const olderSynchronization = projector.synchronize(() => older.promise);
      projector.handleEvent({ playbackState: 'playing' });
      const newerSynchronization = projector.synchronize(() => newer.promise);
      projector.handleEvent({ volumePercent: 25 });
      const before = replicant.value;
      const writesBefore = writes().length;
      const newerStatus = createMockStatus({ playbackState: 'paused' });
      const olderStatus = createMockStatus({ playbackState: 'stopped', nowPlaying: null });

      if (order === '先') {
        older.resolve(ok(olderStatus));
        await olderSynchronization;
        expect(replicant.value).toBe(before);
        expect(writes()).toHaveLength(writesBefore);
        expect(observePlayback.mock.calls).toEqual([['playing']]);
        newer.resolve(ok(newerStatus));
        await newerSynchronization;
      } else {
        newer.resolve(ok(newerStatus));
        await newerSynchronization;
        older.resolve(ok(olderStatus));
        await olderSynchronization;
      }

      expect(replicant.value).toMatchObject({ ...newerStatus, volumePercent: 25 });
      expect(writes()).toHaveLength(writesBefore + 1);
      expect(observePlayback.mock.calls).toEqual([['playing'], ['paused']]);
      expect(recordTrackChange).toHaveBeenCalledOnce();
    });

    it.each(['失敗結果', '拒否', '同期例外'] as const)(
      '取得の%sでは状態を変更せず後続の同期を実行できる',
      async (failure) => {
        const { projector, replicant, writes, observePlayback, recordTrackChange } = createSynchronizationFixture();
        projector.handleEvent({ playbackState: 'playing' });
        const before = replicant.value;
        const writesBefore = writes().length;
        const fetchStatus: BgmPlayerGateway['fetchStatus'] = () => {
          if (failure === '同期例外') throw new Error('取得失敗');
          if (failure === '拒否') return Promise.reject(new Error('取得失敗'));
          return Promise.resolve(err(appError('EXTERNAL', '取得失敗')));
        };

        await expect(projector.synchronize(fetchStatus)).resolves.toBeUndefined();

        expect(replicant.value).toBe(before);
        expect(writes()).toHaveLength(writesBefore);
        expect(observePlayback.mock.calls).toEqual([['playing']]);
        expect(recordTrackChange).not.toHaveBeenCalled();
        const recovered = createMockStatus({ playbackState: 'paused' });
        await projector.synchronize(() => Promise.resolve(ok(recovered)));
        expect(replicant.value).toMatchObject(recovered);
        expect(observePlayback.mock.calls).toEqual([['playing'], ['paused']]);
      },
    );

    it('最新の取得が失敗しても先行要求の結果を採用しない', async () => {
      const { projector, replicant, writes, observePlayback } = createSynchronizationFixture();
      const older = Promise.withResolvers<Awaited<ReturnType<BgmPlayerGateway['fetchStatus']>>>();
      const olderSynchronization = projector.synchronize(() => older.promise);
      projector.handleEvent({ playbackState: 'playing' });
      const before = replicant.value;
      const writesBefore = writes().length;

      await projector.synchronize(() => Promise.resolve(err(appError('EXTERNAL', '取得失敗'))));
      older.resolve(ok(createMockStatus()));
      await olderSynchronization;

      expect(replicant.value).toBe(before);
      expect(writes()).toHaveLength(writesBefore);
      expect(observePlayback.mock.calls).toEqual([['playing']]);
    });
  });

  it('発行のたびに新規オブジェクトを代入する(参照が毎回変わる)', () => {
    const fixture = buildFixture();
    const projector = createBgmStatusProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      metrics: NOOP_APP_METRICS,
      bgmStatusReplicant: fixture.replicant,
      streamPort: 9091,
    });

    projector.start();
    projector.setConnected(false);
    projector.setConnected(false);

    const writes = fixture.writes();
    expect(writes.length).toBe(3);
    // 隣接する書込は内容が等しくても参照は毎回別物(read-back 合成をしない証跡)。
    expect(writes[1]).not.toBe(writes[2]);
    expect(writes[0]).not.toBe(writes[1]);
  });
});
