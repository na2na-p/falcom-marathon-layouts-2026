import { describe, expect, it } from 'vitest';

import { STAGE_HEIGHT, STAGE_WIDTH } from '@/bundle/graphics/lib/broadcast-stage-geometry';

describe('放送ステージの寸法', () => {
  it('ステージ寸法は配信解像度 1920x1080 に固定される', () => {
    expect(STAGE_WIDTH).toBe(1920);
    expect(STAGE_HEIGHT).toBe(1080);
  });
});

