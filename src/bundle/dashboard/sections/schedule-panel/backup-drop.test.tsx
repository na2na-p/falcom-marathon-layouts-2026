import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { mutationOk, renderPanel } from '@/bundle/dashboard/sections/schedule-panel/test-helpers';

afterEach(() => {
  cleanup();
});

describe('SchedulePanelSection / バックアップのドラッグ', () => {
  it.each([
    ['g-2', '上半分', 125, 175, 1, ['g-1', 'g-99', 'g-2', 'g-3']],
    ['g-2', '下半分', 175, 125, 2, ['g-1', 'g-2', 'g-99', 'g-3']],
    ['g-3', '下半分', 275, 225, 3, ['g-1', 'g-2', 'g-3', 'g-99']],
  ] as const)('予定行 %s の%sに表示した位置へ差し込む', async (
    overId, _half, pointerY, oppositeY, position, expectedOrder,
  ) => {
    const send = vi.fn().mockResolvedValue(mutationOk);
    const rectangles = new Map([
      ['schedule-row-g-1', new DOMRect(0, 0, 200, 100)],
      ['schedule-row-g-2', new DOMRect(0, 100, 200, 100)],
      ['schedule-row-g-3', new DOMRect(0, 200, 200, 100)],
      ['backup-row-g-99', new DOMRect(300, 0, 200, 100)],
      ['schedule-drag-overlay', new DOMRect(300, 0, 200, 100)],
    ]);
    using measure = vi.spyOn(Element.prototype, 'getBoundingClientRect');
    measure.mockImplementation(function (this: Pick<Element, 'getAttribute'>): Readonly<DOMRect> {
      return rectangles.get(this.getAttribute('data-testid') ?? '') ?? new DOMRect();
    });
    renderPanel(send);
    const target = screen.getByTestId(`schedule-row-${overId}`);

    fireEvent.pointerDown(screen.getByTestId('backup-row-drag-g-99'), {
      isPrimary: true,
      button: 0,
      clientX: 400,
      clientY: 50,
    });
    fireEvent.pointerMove(document, { clientX: 390, clientY: 50 });
    await waitFor(() => {
      expect(screen.getByTestId('schedule-drag-overlay')).toBeTruthy();
    });
    fireEvent.pointerMove(document, { clientX: 100, clientY: oppositeY });
    await waitFor(() => {
      expect(target.style.boxShadow).not.toBe('');
    });
    const oppositeIndicator = target.style.boxShadow;
    fireEvent.pointerMove(document, { clientX: 100, clientY: pointerY });
    await waitFor(() => {
      expect(target.style.boxShadow).not.toBe('');
      expect(target.style.boxShadow).not.toBe(oppositeIndicator);
    });
    fireEvent.pointerUp(document);

    expect(screen.getAllByTestId(/^schedule-row-g-/).map((row) => row.dataset['testid']))
      .toEqual(expectedOrder.map((id) => `schedule-row-${id}`));
    expect(target.style.boxShadow).toBe('');
    expect(send).not.toHaveBeenCalled();
    await waitFor(() => {
      fireEvent.click(screen.getByTestId('schedule-apply'));
      expect(send).toHaveBeenCalledWith('schedule:insertBackup', { gameId: 'g-99', position });
    });
  });
});
