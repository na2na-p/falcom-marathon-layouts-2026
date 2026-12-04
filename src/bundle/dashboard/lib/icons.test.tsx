import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

afterEach(() => {
  cleanup();
});

import {
  NextTrackIcon,
  PauseIcon,
  PlayIcon,
  PrevTrackIcon,
} from '@/bundle/dashboard/lib/icons';

// 配信オペレーター視点でアイコン主体ボタンを押しやすくするため、
// 全アイコンの default size を「視認しやすい大きめ (>=24px)」に揃える。
// Material/HIG の touch target 44px を、外側 Button padding と合算して満たす分担。
describe('dashboard icons', () => {
  const cases = [
    { name: 'PlayIcon', Component: PlayIcon },
    { name: 'PauseIcon', Component: PauseIcon },
    { name: 'NextTrackIcon', Component: NextTrackIcon },
    { name: 'PrevTrackIcon', Component: PrevTrackIcon },
  ] as const satisfies readonly {
    readonly name: string;
    readonly Component: typeof PlayIcon;
  }[];

  it.each(cases)(
    '$name の default size はオペレーター視認向けに 24px 以上',
    ({ Component, name }) => {
      render(<Component testId={`icon-${name}`} />);
      const svg = screen.getByTestId(`icon-${name}`);
      const width = Number.parseInt(svg.style.width, 10);
      const height = Number.parseInt(svg.style.height, 10);
      expect(width).toBeGreaterThanOrEqual(24);
      expect(height).toBeGreaterThanOrEqual(24);
    },
  );

  it('size を明示すれば優先される (default を上書きできる)', () => {
    render(<PlayIcon size={32} testId="icon-custom" />);
    const svg = screen.getByTestId('icon-custom');
    expect(svg.style.width).toBe('32px');
    expect(svg.style.height).toBe('32px');
  });
});
