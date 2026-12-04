import { describe, expect, it } from 'vitest';

import { decideDropIndicator } from '@/bundle/dashboard/sections/schedule-panel/decide-drop-indicator';

describe('decideDropIndicator', () => {
  it.each([
    ['before', 'top'],
    ['after', 'bottom'],
  ] as const)('バックアップの %s に対応する指標を返す', (backupSide, expected) => {
    expect(decideDropIndicator({
      isOver: true,
      isDragging: false,
      isScheduled: true,
      activeIndex: -1,
      overIndex: 1,
      backupSide,
    })).toBe(expected);
  });

  it('バックアップを予定以外の行に重ねても指標を表示しない', () => {
    expect(decideDropIndicator({
      isOver: true,
      isDragging: false,
      isScheduled: false,
      activeIndex: -1,
      overIndex: 0,
      backupSide: 'after',
    })).toBe('none');
  });

  it.each([
    ['over でない', false, false, true, 2, 1, 'none'],
    ['自分を dragging 中', true, true, true, 2, 1, 'none'],
    ['予定行でない', true, false, false, 2, 1, 'none'],
    ['下方向へ移動する', true, false, true, 1, 2, 'bottom'],
    ['上方向へ移動する', true, false, true, 2, 1, 'top'],
  ])('%s場合の指標を返す', (_label, isOver, isDragging, isScheduled, activeIndex, overIndex, expected) => {
    expect(decideDropIndicator({
      isOver,
      isDragging,
      isScheduled,
      activeIndex,
      overIndex,
      backupSide: undefined,
    })).toBe(expected);
  });
});
