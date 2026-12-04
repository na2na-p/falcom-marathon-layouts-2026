
import { describe, expect, it } from 'vitest';

import type { BgmStatusDTO } from '@/application/bgm-playback-read-contract';
import {
  computeReconnectDelayMs,
  resolveBgmStreamUrl,
  shouldConnectBgmStream,
} from '@/bundle/graphics/lib/bgm-connection';

type BgmStreamLocation =
  Parameters<typeof resolveBgmStreamUrl>[0];

const createLocation = (
  overrides: Partial<BgmStreamLocation> = {},
): BgmStreamLocation => ({
  protocol: 'http:',
  host: 'stream.local:9090',
  hostname: 'stream.local',
  ...overrides,
});

const createStatus = (
  overrides: Partial<BgmStatusDTO> = {},
): BgmStatusDTO => ({
  configured: true,
  connected: true,
  playbackState: 'playing',
  nowPlaying: null,
  volumePercent: 50,
  streamPort: 9300,
  ...overrides,
});

describe('shouldConnectBgmStream', () => {
  it('configured かつ streamPort > 0 なら接続する', () => {
    expect(shouldConnectBgmStream(createStatus())).toBe(true);
  });

  it('未取得(undefined)は接続しない', () => {
    expect(shouldConnectBgmStream(undefined)).toBe(false);
  });

  it('BGM サブシステム未起動(configured=false)は接続しない', () => {
    expect(shouldConnectBgmStream(createStatus({ configured: false }))).toBe(
      false,
    );
  });

  it('配信ポート未確定(streamPort=0)は接続しない', () => {
    expect(shouldConnectBgmStream(createStatus({ streamPort: 0 }))).toBe(false);
  });

  it('go-librespot 切断中(connected=false)でも配信条件が立っていれば接続を維持する', () => {
    expect(shouldConnectBgmStream(createStatus({ connected: false }))).toBe(
      true,
    );
  });
});

describe('resolveBgmStreamUrl', () => {
  it('http 配信では hostname と streamPort から ws:// URL を直結で組み立てる', () => {
    expect(resolveBgmStreamUrl(createLocation(), 9300)).toBe(
      'ws://stream.local:9300',
    );
  });

  it('https 配信では同一オリジンの固定パス wss://<host>/bgm-pcm へ向ける(port は載せない)', () => {
    expect(
      resolveBgmStreamUrl(
        createLocation({ protocol: 'https:', host: 'layouts.example.test' }),
        9300,
      ),
    ).toBe('wss://layouts.example.test/bgm-pcm');
  });

  it('https 配信では streamPort の値に関わらず同一オリジンパスへ向ける', () => {
    expect(
      resolveBgmStreamUrl(
        createLocation({ protocol: 'https:', host: 'layouts.example.test' }),
        12345,
      ),
    ).toBe('wss://layouts.example.test/bgm-pcm');
  });
});

describe('computeReconnectDelayMs', () => {
  it('1 秒起点の指数バックオフ(1, 2, 4, 8, 16 秒)で増加する', () => {
    expect(computeReconnectDelayMs(0)).toBe(1000);
    expect(computeReconnectDelayMs(1)).toBe(2000);
    expect(computeReconnectDelayMs(2)).toBe(4000);
    expect(computeReconnectDelayMs(3)).toBe(8000);
    expect(computeReconnectDelayMs(4)).toBe(16_000);
  });

  it('上限 30 秒で頭打ちになる', () => {
    expect(computeReconnectDelayMs(5)).toBe(30_000);
    expect(computeReconnectDelayMs(10)).toBe(30_000);
  });

  it('無限リトライを想定した巨大な試行回数でも発散せず上限を返す', () => {
    expect(computeReconnectDelayMs(10_000)).toBe(30_000);
  });

  it('負・小数の試行回数は安全側(0 起点・切り捨て)へ丸める', () => {
    expect(computeReconnectDelayMs(-1)).toBe(1000);
    expect(computeReconnectDelayMs(1.9)).toBe(2000);
  });
});
