import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

import { ConfirmButton } from '@/bundle/dashboard/components/ConfirmButton';

describe('ConfirmButton', () => {
  it('confirm が true を返したら onConfirm を呼ぶ', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const onConfirm = vi.fn();
    render(
      <ConfirmButton
        testId="dangerous"
        confirmMessage="really?"
        onConfirm={onConfirm}
      >
        Run
      </ConfirmButton>,
    );
    fireEvent.click(screen.getByTestId('dangerous'));
    expect(confirm).toHaveBeenCalledExactlyOnceWith('really?');
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('confirm が false を返したら onConfirm を呼ばない', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const onConfirm = vi.fn();
    render(
      <ConfirmButton
        testId="dangerous"
        confirmMessage="really?"
        onConfirm={onConfirm}
      >
        Run
      </ConfirmButton>,
    );
    fireEvent.click(screen.getByTestId('dangerous'));
    expect(confirm).toHaveBeenCalledExactlyOnceWith('really?');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('disabled のときは confirm すら呼ばない', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const onConfirm = vi.fn();
    render(
      <ConfirmButton
        testId="dangerous"
        confirmMessage="really?"
        onConfirm={onConfirm}
        disabled
      >
        Run
      </ConfirmButton>,
    );
    fireEvent.click(screen.getByTestId('dangerous'));
    expect(confirm).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('loading のときは confirm すら呼ばずラベルが「処理中…」になる', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const onConfirm = vi.fn();
    render(
      <ConfirmButton
        testId="dangerous"
        confirmMessage="really?"
        onConfirm={onConfirm}
        loading
      >
        Run
      </ConfirmButton>,
    );
    const btn = screen.getByTestId('dangerous');
    expect(btn.textContent).toContain('処理中…');
    fireEvent.click(btn);
    expect(confirm).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
