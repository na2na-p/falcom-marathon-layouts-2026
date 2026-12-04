import { describe, expect, it } from 'vitest';

import {
  bgmCaptionScrollDurationSeconds,
  shouldScrollBgmCaption,
} from '@/bundle/graphics/lib/bgm-caption-scroll-policy';

describe('shouldScrollBgmCaption', () => {
  it('テキスト実幅がバー内側幅を超えるときスクロールする', () => {
    expect(shouldScrollBgmCaption(1400, 1292)).toBe(true);
  });

  it('テキスト実幅がバー内側幅に収まるときはスクロールしない', () => {
    expect(shouldScrollBgmCaption(800, 1292)).toBe(false);
  });

  it('ちょうど同じ幅ははみ出しではない(静止)', () => {
    expect(shouldScrollBgmCaption(1292, 1292)).toBe(false);
  });

  it('未計測(幅 0)はスクロールしない', () => {
    expect(shouldScrollBgmCaption(0, 0)).toBe(false);
  });
});

describe('bgmCaptionScrollDurationSeconds', () => {
  it('1 周時間はテキスト幅に比例し、選曲理由と同じ速度 50px/秒で流れる', () => {
    expect(bgmCaptionScrollDurationSeconds(1000)).toBe(20);
    expect(bgmCaptionScrollDurationSeconds(2400)).toBe(48);
  });

  it('短いテキストでも選曲理由と同じ下限 10 秒を下回らない', () => {
    expect(bgmCaptionScrollDurationSeconds(100)).toBe(10);
    expect(bgmCaptionScrollDurationSeconds(0)).toBe(10);
  });
});
