import { describe, expect, it } from 'vitest';

import type { SpotifyConnectionStatusDto } from '@/application/spotify-connection-status';
import type { SpotifyLinkDTO } from '@/application/spotify-link-read-contract';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import {
  createSpotifyLinkProjector,
} from '@/bundle/extension/spotify-link-projector';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

// NodeCG server 相当の fixture。value setter は代入値を new Proxy(next, {}) でラップして保持する
// (素 object の fake は NodeCG server の実態と乖離して bug を素通しするため必須)。
// 併せて書込履歴(ラップ前の生値)を記録し「常に新規オブジェクト代入」を検証する。
const buildFixture = (): {
  readonly replicant: ReplicantValueStore<SpotifyLinkDTO>;
  readonly writes: () => readonly (SpotifyLinkDTO | undefined)[];
} => {
  const currentRef: MutableRef<SpotifyLinkDTO | undefined> = {
    current: undefined,
  };
  const writesRef: MutableRef<readonly (SpotifyLinkDTO | undefined)[]> = {
    current: [],
  };
  const replicant: ReplicantValueStore<SpotifyLinkDTO> = {
    get value(): SpotifyLinkDTO | undefined {
      return currentRef.current;
    },
    set value(next: SpotifyLinkDTO | undefined) {
      // eslint-disable-next-line functional/immutable-data -- test fixture: 書込履歴の記録(参照検証用)
      writesRef.current = [...writesRef.current, next];
      // eslint-disable-next-line functional/immutable-data -- test fixture: NodeCG server の Proxy ラップを模す
      currentRef.current = next === undefined ? undefined : new Proxy(next, {});
    },
  };
  return {
    replicant,
    writes: (): readonly (SpotifyLinkDTO | undefined)[] => writesRef.current,
  };
};

const SNAPSHOT: SpotifyConnectionStatusDto = {
  connected: true,
  expiresAt: '2027-01-25T12:00:00.000Z',
  authorizedAt: '2026-07-25T12:00:00.000Z',
};

describe('createSpotifyLinkProjector', () => {
  it('reset() は schema default へ強制リセットする(未設定の起動時書き戻し)', () => {
    const fixture = buildFixture();
    const projector = createSpotifyLinkProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      spotifyLinkReplicant: fixture.replicant,
    });

    projector.restore(SNAPSHOT);
    projector.setPendingAuth(true);
    projector.markAuthorizationFailed('認可エラー');
    projector.reset();

    expect(fixture.replicant.value).toEqual({
      configured: false, connected: false, authorizedAt: '', expiresAt: '', pendingAuth: false, lastError: '',
    });
  });

  it('未接続の復元値 は configured:true・未接続で発行する(トークン不在)', () => {
    const fixture = buildFixture();
    const projector = createSpotifyLinkProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      spotifyLinkReplicant: fixture.replicant,
    });

    projector.restore({ connected: false, authorizedAt: '', expiresAt: '' });

    expect(fixture.replicant.value).toEqual({
      configured: true,
      connected: false,
      authorizedAt: '',
      expiresAt: '',
      pendingAuth: false,
      lastError: '',
    });
  });

  it('restore(トークンあり) は接続済みとして認可時刻・失効目安を復元する(再起動後の維持)', () => {
    const fixture = buildFixture();
    const projector = createSpotifyLinkProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      spotifyLinkReplicant: fixture.replicant,
    });

    projector.restore(SNAPSHOT);

    expect(fixture.replicant.value).toEqual({
      configured: true,
      connected: true,
      authorizedAt: '2026-07-25T12:00:00.000Z',
      expiresAt: '2027-01-25T12:00:00.000Z',
      pendingAuth: false,
      lastError: '',
    });
  });

  it('setPendingAuth は承認待ちを立て / 解除する(他のフィールドは保持)', () => {
    const fixture = buildFixture();
    const projector = createSpotifyLinkProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      spotifyLinkReplicant: fixture.replicant,
    });
    projector.restore(SNAPSHOT);

    projector.setPendingAuth(true);
    expect(fixture.replicant.value?.pendingAuth).toBe(true);
    expect(fixture.replicant.value?.connected).toBe(true);

    projector.setPendingAuth(false);
    expect(fixture.replicant.value?.pendingAuth).toBe(false);
  });

  it('markAuthorized は接続と時刻を更新し待機状態は通知された値を保持する', () => {
    const fixture = buildFixture();
    const projector = createSpotifyLinkProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      spotifyLinkReplicant: fixture.replicant,
    });
    projector.restore({ connected: false, authorizedAt: '', expiresAt: '' });
    projector.setPendingAuth(true);
    projector.markAuthorizationFailed('前回の失敗');

    projector.markAuthorized('2026-07-25T12:00:00.000Z');

    expect(fixture.replicant.value).toEqual({
      configured: true,
      connected: true,
      authorizedAt: '2026-07-25T12:00:00.000Z',
      expiresAt: '2027-01-25T12:00:00.000Z',
      pendingAuth: true,
      lastError: '',
    });
  });

  it('markAuthorizationFailed はエラーだけを更新し接続と待機状態を保持する', () => {
    const fixture = buildFixture();
    const projector = createSpotifyLinkProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      spotifyLinkReplicant: fixture.replicant,
    });
    projector.restore(SNAPSHOT);
    projector.setPendingAuth(true);

    projector.markAuthorizationFailed('接続に失敗しました');

    expect(fixture.replicant.value?.connected).toBe(true);
    expect(fixture.replicant.value?.pendingAuth).toBe(true);
    expect(fixture.replicant.value?.lastError).toBe('接続に失敗しました');
  });

  it('markPermanentFailure は未接続へ倒し直近エラーを残す(認可失効)', () => {
    const fixture = buildFixture();
    const projector = createSpotifyLinkProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      spotifyLinkReplicant: fixture.replicant,
    });
    projector.restore(SNAPSHOT);

    projector.markPermanentFailure('認可が失効しました');

    expect(fixture.replicant.value?.connected).toBe(false);
    expect(fixture.replicant.value?.lastError).toBe('認可が失効しました');
    // 認可時刻は履歴として残す(いつまで有効だったかを画面で示すため)。
    expect(fixture.replicant.value?.authorizedAt).toBe('2026-07-25T12:00:00.000Z');
  });

  it('発行のたびに新規オブジェクトを代入する(読み戻し合成をしない証跡)', () => {
    const fixture = buildFixture();
    const projector = createSpotifyLinkProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      spotifyLinkReplicant: fixture.replicant,
    });

    projector.restore({ connected: false, authorizedAt: '', expiresAt: '' });
    projector.setPendingAuth(true);
    projector.setPendingAuth(true);

    const writes = fixture.writes();
    expect(writes).toHaveLength(3);
    expect(writes[1]).not.toBe(writes[2]);
    expect(writes[0]).not.toBe(writes[1]);
  });

  it('Replicant 書込で例外が出ても warn に潰して継続する', () => {
    const throwing: ReplicantValueStore<SpotifyLinkDTO> = {
      get value(): SpotifyLinkDTO | undefined {
        return undefined;
      },
      set value(_next: SpotifyLinkDTO | undefined) {
        throw new Error('schema violation');
      },
    };
    const warnings: MutableRef<readonly string[]> = { current: [] };
    const projector = createSpotifyLinkProjector({
      errorReporter: NOOP_ERROR_REPORTER,
      spotifyLinkReplicant: throwing,
      logger: {
        warn: (message: string): void => {
          // eslint-disable-next-line functional/immutable-data -- test fixture: warn の観察ログ累積
          warnings.current = [...warnings.current, message];
        },
      },
    });

    expect(() => {
      projector.reset();
    }).not.toThrow();
    expect(warnings.current).toHaveLength(1);
  });
});
