import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
});

import { PerformerAccountSection } from '@/bundle/dashboard/sections/performer-account';
import { ok } from '@/domain/shared/result';

describe('PerformerAccountSection', () => {
  it('入力して反映ボタンで performerAccount:set を送る', async () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <PerformerAccountSection
        sendMessage={send}
        performerAccountDisplay={undefined}
      />,
    );
    fireEvent.change(screen.getByTestId('performer-account-interval'), {
      target: { value: '20' },
    });
    fireEvent.click(screen.getByTestId('performer-account-submit'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('performerAccount:set', {
        rotationIntervalSeconds: 20,
      });
    });
  });

  it('Replicant 未取得時は入力の初期値が 15', () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <PerformerAccountSection
        sendMessage={send}
        performerAccountDisplay={undefined}
      />,
    );
    expect(
      screen.getByTestId('performer-account-interval'),
    ).toHaveProperty('value', '15');
  });

  it('Replicant に値があるときは入力の初期値がその値の文字列', () => {
    const send = vi.fn().mockResolvedValue(ok({ applied: true }));
    render(
      <PerformerAccountSection
        sendMessage={send}
        performerAccountDisplay={{ rotationIntervalSeconds: 30 }}
      />,
    );
    expect(
      screen.getByTestId('performer-account-interval'),
    ).toHaveProperty('value', '30');
  });
});
