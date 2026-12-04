import { describe, expect, it } from 'vitest';

import type { BgmStatusDTO } from '@/application/bgm-playback-read-contract';
import { selectBgmTrackReason } from '@/bundle/graphics/lib/bgm-track-reason';

const status = (overrides: Partial<BgmStatusDTO> = {}): BgmStatusDTO => ({
  configured: true,
  connected: true,
  playbackState: 'playing',
  nowPlaying: { trackUri: 'spotify:track:a', trackName: '曲', albumName: '盤', artistNames: [] },
  volumePercent: 50,
  streamPort: 9300,
  ...overrides,
});

describe('選曲理由の表示判定', () => {
  const reasons = { entries: [{ trackUri: 'spotify:track:a', reason: ' 思い出の一曲 ' }] };

  it('再生中で現在曲に一致する非空の理由を返す', () => {
    expect(selectBgmTrackReason(status(), undefined, reasons)).toBe('思い出の一曲');
  });

  it.each([
    ['停止中', status({ playbackState: 'stopped' }), undefined],
    ['再生曲なし', status({ nowPlaying: null }), undefined],
    ['フレームのみ', status(), { enabled: true }],
    ['理由なし', status(), undefined],
    ['空白理由', status(), undefined],
  ] as const)('%s の場合は表示しない', (label, currentStatus, frameOnly) => {
    const entries = label === '空白理由'
      ? { entries: [{ trackUri: 'spotify:track:a', reason: '  ' }] }
      : label === '理由なし' ? { entries: [] } : reasons;
    expect(selectBgmTrackReason(currentStatus, frameOnly, entries)).toBeNull();
  });

  it('URI が空のときは一致扱いにしない', () => {
    expect(selectBgmTrackReason(status({ nowPlaying: { trackUri: '', trackName: '', albumName: '', artistNames: [] } }), undefined, { entries: [{ trackUri: '', reason: '理由' }] })).toBeNull();
  });
});
