import { describe, expect, it } from 'vitest';

import { runnerTimingStatusLabel } from '@/bundle/dashboard/lib/runner-status-presentation';

describe('runnerTimingStatusLabel', () => {
  it('notStarted は「未開始」を返す', () => {
    expect(runnerTimingStatusLabel('notStarted')).toBe('未開始');
  });

  it('running は「計測中」を返す', () => {
    expect(runnerTimingStatusLabel('running')).toBe('計測中');
  });

  it('paused は「一時停止」を返す', () => {
    expect(runnerTimingStatusLabel('paused')).toBe('一時停止');
  });

  it('finished は「完走」を返す(「停止」に落とさない)', () => {
    expect(runnerTimingStatusLabel('finished')).toBe('完走');
  });

  it('forfeit は「リタイア」を返す', () => {
    expect(runnerTimingStatusLabel('forfeit')).toBe('リタイア');
  });

  it('未知値・未配信 (null/undefined) は「不明」に集約する', () => {
    expect(runnerTimingStatusLabel('unexpected')).toBe('不明');
    expect(runnerTimingStatusLabel(null)).toBe('不明');
    expect(runnerTimingStatusLabel(undefined)).toBe('不明');
  });
});
