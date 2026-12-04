import { describe, expect, it, vi } from 'vitest';

import { readBgmPlaybackMessage, sendBgmPlaybackMessage } from '@/bundle/graphics/lib/bgm-playback-worklet-contract';

describe('BGM 再生スレッドの通信', () => {
  it('リセット指示と PCM を送信し、受信側で同じ内容を復元する', () => {
    const postMessage = vi.fn<(message: unknown, ...options: readonly unknown[]) => void>();
    sendBgmPlaybackMessage({ postMessage }, 'reset');
    expect(postMessage).toHaveBeenLastCalledWith('reset', []);
    expect(readBgmPlaybackMessage('reset')).toBe('reset');
    const samples = new Float32Array([-1, 0, 0.5]);
    sendBgmPlaybackMessage({ postMessage }, samples);
    expect(postMessage).toHaveBeenLastCalledWith(samples, [samples.buffer]);
    expect(readBgmPlaybackMessage(samples)).toEqual(new Float32Array([-1, 0, 0.5]));
    const received = structuredClone(samples, { transfer: [samples.buffer] });
    expect(Array.from(received)).toEqual([-1, 0, 0.5]);
    expect(samples.byteLength).toBe(0);
  });

  it.each([null, undefined, '未知の指示', [1, 2], new Int16Array([1, 2])])(
    '契約にないメッセージ %s は処理しない', (message) => {
      expect(readBgmPlaybackMessage(message)).toBeUndefined();
    },
  );
});
