import { describe, expect, it } from 'vitest';

import { noticeScrollDurationSeconds, shouldScrollNotice } from '@/bundle/graphics/lib/notice-scroll-policy';

describe('お知らせのスクロール方針', () => {
  it('内容幅が領域幅を超える場合だけスクロールする', () => {
    expect(shouldScrollNotice(1400, 1200)).toBe(true);
    expect(shouldScrollNotice(1200, 1200)).toBe(false);
    expect(shouldScrollNotice(0, 0)).toBe(false);
  });

  it('速度 80px/秒で周回し、最短時間は 8 秒にする', () => {
    expect(noticeScrollDurationSeconds(1600)).toBe(20);
    expect(noticeScrollDurationSeconds(100)).toBe(8);
  });

});
