import { describe, expect, it } from 'vitest';

import { projectEndingStart } from '@/domain/progress/ending-start-projection';

describe('エンディング開始予定', () => {
  it.each([
    { start: '2026-06-21T11:00:00.000Z', estimate: 3600, prep: 600, expected: '2026-06-21T12:10:00.000Z' },
    { start: '2026-06-21T11:00:00.000Z', estimate: 3600, prep: -60, expected: '2026-06-21T11:59:00.000Z' },
    { start: undefined, estimate: 3600, prep: 0, expected: undefined },
    { start: '不正', estimate: 3600, prep: 0, expected: undefined },
    { start: '2026-06-21T11:00:00.000Z', estimate: undefined, prep: 0, expected: undefined },
  ])('最終ゲームの開始 $start・EST $estimate・準備 $prep から予定を求める', ({ start, estimate, prep, expected }) => {
    expect(projectEndingStart({ lastGameStart: start, estimateSeconds: estimate, prepTimeSeconds: prep }))
      .toBe(expected);
  });
});
