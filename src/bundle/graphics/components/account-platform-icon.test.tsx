import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { AccountPlatformIcon } from '@/bundle/graphics/components/account-platform-icon';
import { type AccountPlatform } from '@/bundle/graphics/lib/account-platform';

afterEach(cleanup);

// 同梱アイコンは外部 URL 読込に依存しない純表示部品。配信先 3 種 + X のプラットフォームごとに
// svg を 1 枚返し、親の文字色に追従させるため fill は currentColor 固定・viewBox は元アイコンのまま保つ。
describe('AccountPlatformIcon', () => {
  it.each(['twitch', 'youtube', 'nicovideo', 'x'] as const)('%s は fill=currentColor の svg を描画する', (platform) => {
    const { container } = render(<AccountPlatformIcon platform={platform} />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('fill')).toBe('currentColor');
    expect(svg?.getAttribute('width')).toBe('100%');
    expect(svg?.getAttribute('height')).toBe('100%');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
  });

  // 上流(RTAinJapan/rtainjapan-layouts)のロゴが path と rect の組み合わせで構成される場合、
  // その図形数を保たないと欠けたロゴになる(Twitch はロゴ内側の 2 本のバーを rect 2 個で持つ)。
  const SHAPE_COUNTS: Readonly<Record<AccountPlatform, { readonly path: number; readonly rect: number }>> = {
    twitch: { path: 1, rect: 2 },
    youtube: { path: 1, rect: 0 },
    nicovideo: { path: 1, rect: 0 },
    x: { path: 1, rect: 0 },
  };

  it.each(['twitch', 'youtube', 'nicovideo', 'x'] as const)('%s は期待する図形数(path/rect)を描画する', (platform) => {
    const { container } = render(<AccountPlatformIcon platform={platform} />);
    const svg = container.querySelector('svg');
    const expected = SHAPE_COUNTS[platform];
    expect(svg?.querySelectorAll('path').length).toBe(expected.path);
    expect(svg?.querySelectorAll('rect').length).toBe(expected.rect);
  });

  it('twitch/youtube/x は 18x18、nicovideo は 24x24 の viewBox を保つ', () => {
    const { container: twitch } = render(<AccountPlatformIcon platform="twitch" />);
    const { container: youtube } = render(<AccountPlatformIcon platform="youtube" />);
    const { container: nicovideo } = render(<AccountPlatformIcon platform="nicovideo" />);
    const { container: x } = render(<AccountPlatformIcon platform="x" />);
    expect(twitch.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 18 18');
    expect(youtube.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 18 18');
    expect(nicovideo.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(x.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 18 18');
  });

  it('x の aria-label は X になる', () => {
    const { container } = render(<AccountPlatformIcon platform="x" />);
    expect(container.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('X');
  });

  // 上流の svg パスデータをそのまま同梱しているかを固定する。THIRD_PARTY_NOTICES.md の
  // 「色指定のみ改変・形状と viewBox は元のまま」を裏付けるため、由来元の d 属性の完全一致で
  // ピン留めする(twitch/youtube は RTAinJapan/rtainjapan-layouts、nicovideo は simple-icons、
  // x は RTAinJapan/rtainjapan-layouts の icon_x.svg 由来)。
  const UPSTREAM_PATH_D: Readonly<Record<AccountPlatform, string>> = {
    twitch:
      'M2,0l-.89,2.89.02,13.33h3.31v1.78h1.78s1.78-1.78,1.78-1.78h3.11l5.78-5.78V0H2ZM15.33,9.56l-2.44,2.44h-4l-2.22,2.22v-2.22h-3.33V1.56h12v8Z',
    youtube:
      'M17.62,4.64c-.21-.78-.82-1.39-1.59-1.6-1.4-.38-7.03-.38-7.03-.38,0,0-5.63,0-7.03.38-.77.21-1.38.82-1.59,1.6-.38,1.41-.38,4.36-.38,4.36,0,0,0,2.95.38,4.36.21.78.82,1.39,1.59,1.6,1.4.38,7.03.38,7.03.38,0,0,5.63,0,7.03-.38.77-.21,1.38-.82,1.59-1.6.38-1.41.38-4.36.38-4.36,0,0,0-2.95-.38-4.36ZM7.16,11.68v-5.35l4.7,2.68-4.7,2.68Z',
    nicovideo:
      'M.4787 7.534v12.1279A2.0213 2.0213 0 0 0 2.5 21.6832h2.3888l1.323 2.0948a.4778.4778 0 0 0 .4043.2205.4778.4778 0 0 0 .441-.2205l1.323-2.0948h6.9828l1.323 2.0948a.4778.4778 0 0 0 .441.2205c.1838 0 .3308-.0735.4043-.2205l1.323-2.0948h2.6462a2.0213 2.0213 0 0 0 2.0213-2.0213V7.5339a2.0213 2.0213 0 0 0-2.0213-1.9845h-7.681l4.4468-4.4469L17.1637 0l-5.1452 5.1452L6.8 0 5.6973 1.1025l4.4102 4.4102H2.5367a2.0213 2.0213 0 0 0-2.058 2.058z',
    x: 'M10.67,7.62L17.22,0h-1.54l-5.69,6.62L5.43,0H.19l6.88,10.01L.19,18h1.54l6.02-7,4.81,7h5.24l-7.14-10.38ZM2.53,1.16h2.16l4.44,6.46-1.2,1.39L2.53,1.16ZM13.33,16.87l-4.72-6.86,1.2-1.39,5.68,8.26h-2.16Z',
  };

  it.each(['twitch', 'youtube', 'nicovideo', 'x'] as const)('%s の path d は上流のパスデータと完全一致する', (platform) => {
    const { container } = render(<AccountPlatformIcon platform={platform} />);
    const svg = container.querySelector('svg');
    expect(svg?.querySelector('path')?.getAttribute('d')).toBe(UPSTREAM_PATH_D[platform]);
  });
});
