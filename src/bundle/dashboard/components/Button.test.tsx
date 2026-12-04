import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
});

import { Button } from '@/bundle/dashboard/components/Button';

describe('Button', () => {
  it('通常時は children を描画しクリックで onClick が呼ばれる', () => {
    const onClick = vi.fn();
    render(
      <Button testId="btn" onClick={onClick}>
        実行する
      </Button>,
    );
    const btn = screen.getByTestId('btn');
    expect(btn.textContent).toContain('実行する');
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('disabled のときは onClick が呼ばれず HTML 属性も disabled になる', () => {
    const onClick = vi.fn();
    render(
      <Button testId="btn" onClick={onClick} disabled>
        実行する
      </Button>,
    );
    const btn = screen.getByTestId('btn');
    expect(btn.hasAttribute('disabled')).toBe(true);
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('loading=true で children が「処理中…」 + Spinner に置き換わり aria-busy=true になる', () => {
    render(
      <Button testId="btn" loading>
        実行する
      </Button>,
    );
    const btn = screen.getByTestId('btn');
    expect(btn.textContent).toContain('処理中…');
    expect(btn.textContent).not.toContain('実行する');
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.getAttribute('data-loading')).toBe('true');
  });

  it('loading=true のときは onClick が呼ばれない (連打抑止の最終防壁)', () => {
    const onClick = vi.fn();
    render(
      <Button testId="btn" onClick={onClick} loading>
        実行する
      </Button>,
    );
    const btn = screen.getByTestId('btn');
    expect(btn.hasAttribute('disabled')).toBe(true);
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

});
