import { EventEmitter } from 'node:events';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { BgmStatusChange } from '@/application/bgm-status-change';
import {
  createGoLibrespotEventsClient,
} from '@/infrastructure/bgm/go-librespot-events-client';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';

type BgmEventsClientListener =
  Parameters<typeof createGoLibrespotEventsClient>[0]['listener'];

const socketFactory = vi.hoisted(() => vi.fn());
vi.mock('ws', () => ({ WebSocket: socketFactory }));

const buildHarness = (): {
  readonly listener: BgmEventsClientListener;
  readonly events: () => readonly BgmStatusChange[];
  readonly connectedLog: () => readonly boolean[];
  readonly emitOpen: () => void;
  readonly emitMessage: (data: string) => void;
  readonly emitClose: () => void;
  readonly createCount: () => number;
  readonly closeCount: () => number;
} => {
  const events = vi.fn<(event: BgmStatusChange) => void>();
  const connected = vi.fn<(value: boolean) => void>();
  const close = vi.fn();
  const current: MutableRef<EventEmitter | undefined> = { current: undefined };
  socketFactory.mockClear();
  socketFactory.mockImplementation(function () {
    const socket = new EventEmitter();
    // eslint-disable-next-line functional/immutable-data -- 古い接続へイベントを誤配信しないよう、現在の socket 参照を保持する
    current.current = socket;
    return { on: socket.on.bind(socket), close };
  });
  return {
    listener: { onEvent: events, onConnectedChange: connected },
    events: (): readonly BgmStatusChange[] => events.mock.calls.map(([event]) => event),
    connectedLog: (): readonly boolean[] => connected.mock.calls.map(([value]) => value),
    emitOpen: (): void => { current.current?.emit('open'); },
    emitMessage: (data): void => { current.current?.emit('message', Buffer.from(data)); },
    emitClose: (): void => { current.current?.emit('close'); },
    createCount: (): number => socketFactory.mock.calls.length,
    closeCount: (): number => close.mock.calls.length,
  };
};

describe('createGoLibrespotEventsClient', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('接続確立で connected:true・受信 JSON をイベントとして通知する', () => {
    const h = buildHarness();
    using client = createGoLibrespotEventsClient({
      errorReporter: NOOP_ERROR_REPORTER,
      wsUrl: 'ws://go-librespot:3678/events',
      listener: h.listener,
    });

    client.start();
    h.emitOpen();
    h.emitMessage(JSON.stringify({ type: 'will_play' }));
    h.emitMessage(JSON.stringify({
      type: 'metadata', data: {
        uri: 'spotify:track:fake', name: '架空曲', album_name: '架空アルバム', artist_names: ['架空アーティスト'],
      },
    }));
    h.emitMessage(JSON.stringify({ type: 'volume', data: { value: 33, max: 64 } }));
    h.emitMessage(JSON.stringify({ type: 'not_playing' }));
    h.emitMessage(JSON.stringify({ type: 'paused' }));
    h.emitMessage(JSON.stringify({ type: 'inactive' }));

    expect(h.connectedLog()).toEqual([true]);
    expect(h.events()).toEqual([
      { playbackState: 'playing' },
      { nowPlaying: {
        trackUri: 'spotify:track:fake', trackName: '架空曲', albumName: '架空アルバム',
        artistNames: ['架空アーティスト'],
      } },
      { volumePercent: 52 }, { playbackState: 'paused' }, { playbackState: 'stopped' },
    ]);
  });

  it('切断で connected:false を通知しバックオフ後に再接続する', () => {
    vi.useFakeTimers();
    const h = buildHarness();
    using client = createGoLibrespotEventsClient({
      errorReporter: NOOP_ERROR_REPORTER,
      wsUrl: 'ws://go-librespot:3678/events',
      listener: h.listener,
    });

    client.start();
    h.emitOpen();
    expect(h.createCount()).toBe(1);

    h.emitClose();
    expect(h.connectedLog()).toEqual([true, false]);

    // 初回バックオフ(300ms)経過で再接続する。
    vi.advanceTimersByTime(300);
    expect(h.createCount()).toBe(2);

    client.stop();
  });

  it('stop 後は再接続しない', () => {
    vi.useFakeTimers();
    const h = buildHarness();
    using client = createGoLibrespotEventsClient({
      errorReporter: NOOP_ERROR_REPORTER,
      wsUrl: 'ws://go-librespot:3678/events',
      listener: h.listener,
    });

    client.start();
    h.emitOpen();
    client.stop();
    h.emitClose();
    vi.advanceTimersByTime(60_000);

    // start で 1 回のみ・stop 後の close/タイマーでは再接続しない。
    expect(h.createCount()).toBe(1);
  });
});
