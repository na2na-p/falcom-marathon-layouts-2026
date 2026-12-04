import { describe, expect, it } from 'vitest';

import {
  BROADCAST_TEXT_FIT_MIN_FONT_SIZE_PX,
  BROADCAST_TEXT_FIT_STEP_PX,
} from '@/bundle/graphics/lib/broadcast-text-fitting-policy';

describe('TITLE_FIT トークン', () => {
  it('縮小刻みは 4px・下限は 24px を契約として固定する', () => {
    expect(BROADCAST_TEXT_FIT_STEP_PX).toBe(4);
    expect(BROADCAST_TEXT_FIT_MIN_FONT_SIZE_PX).toBe(24);
  });
});
