import type { CSSProperties, ReactElement } from 'react';

import type { AccountPlatform } from '@/bundle/graphics/lib/account-platform';

// 出演者のアカウント表示(配信先 + X)で使う単色アイコンをコード同梱で持つ(外部 URL 読込に
// 依存しない)。Twitch / YouTube / X は RTAinJapan/rtainjapan-layouts(Apache-2.0)由来、
// ニコニコは simple-icons(CC0 1.0)の niconico 由来。由来・改変内容・ライセンス表記は
// THIRD_PARTY_NOTICES.md 参照。
// ACCOUNT_PLATFORMS にキーを追加すると、Record の全キー必須制約によりこの表がコンパイルエラーに
// なり、追記漏れをコンパイラが検出する(下記 PLATFORM_LABEL と同方針)。
const PLATFORM_ICON: Readonly<Record<AccountPlatform, ReactElement>> = {
  twitch: (
    <svg viewBox="0 0 18 18" width="100%" height="100%" fill="currentColor" aria-hidden="true">
      <path
        fillRule="evenodd"
        d="M2,0l-.89,2.89.02,13.33h3.31v1.78h1.78s1.78-1.78,1.78-1.78h3.11l5.78-5.78V0H2ZM15.33,9.56l-2.44,2.44h-4l-2.22,2.22v-2.22h-3.33V1.56h12v8Z"
      />
      <rect x={11.33} y={4.44} width={1.56} height={4.44} />
      <rect x={7.33} y={4.44} width={1.56} height={4.44} />
    </svg>
  ),
  youtube: (
    <svg viewBox="0 0 18 18" width="100%" height="100%" fill="currentColor" aria-hidden="true">
      <path d="M17.62,4.64c-.21-.78-.82-1.39-1.59-1.6-1.4-.38-7.03-.38-7.03-.38,0,0-5.63,0-7.03.38-.77.21-1.38.82-1.59,1.6-.38,1.41-.38,4.36-.38,4.36,0,0,0,2.95.38,4.36.21.78.82,1.39,1.59,1.6,1.4.38,7.03.38,7.03.38,0,0,5.63,0,7.03-.38.77-.21,1.38-.82,1.59-1.6.38-1.41.38-4.36.38-4.36,0,0,0-2.95-.38-4.36ZM7.16,11.68v-5.35l4.7,2.68-4.7,2.68Z" />
    </svg>
  ),
  nicovideo: (
    <svg viewBox="0 0 24 24" width="100%" height="100%" fill="currentColor" aria-hidden="true">
      <path d="M.4787 7.534v12.1279A2.0213 2.0213 0 0 0 2.5 21.6832h2.3888l1.323 2.0948a.4778.4778 0 0 0 .4043.2205.4778.4778 0 0 0 .441-.2205l1.323-2.0948h6.9828l1.323 2.0948a.4778.4778 0 0 0 .441.2205c.1838 0 .3308-.0735.4043-.2205l1.323-2.0948h2.6462a2.0213 2.0213 0 0 0 2.0213-2.0213V7.5339a2.0213 2.0213 0 0 0-2.0213-1.9845h-7.681l4.4468-4.4469L17.1637 0l-5.1452 5.1452L6.8 0 5.6973 1.1025l4.4102 4.4102H2.5367a2.0213 2.0213 0 0 0-2.058 2.058z" />
    </svg>
  ),
  x: (
    <svg viewBox="0 0 18 18" width="100%" height="100%" fill="currentColor" aria-hidden="true">
      <path d="M10.67,7.62L17.22,0h-1.54l-5.69,6.62L5.43,0H.19l6.88,10.01L.19,18h1.54l6.02-7,4.81,7h5.24l-7.14-10.38ZM2.53,1.16h2.16l4.44,6.46-1.2,1.39L2.53,1.16ZM13.33,16.87l-4.72-6.86,1.2-1.39,5.68,8.26h-2.16Z" />
    </svg>
  ),
};

// プラットフォームごとの表示名。ACCOUNT_PLATFORMS にキーを追加すると、Record の全キー必須制約
// によりこの表がコンパイルエラーになり、追記漏れをコンパイラが検出する(アイコン本体は
// 上記 PLATFORM_ICON と同方針)。
const PLATFORM_LABEL: Readonly<Record<AccountPlatform, string>> = {
  twitch: 'Twitch',
  youtube: 'YouTube',
  nicovideo: 'ニコニコ',
  x: 'X',
};

export const AccountPlatformIcon = ({
  platform,
  testId,
  style,
}: {
  readonly platform: AccountPlatform;
  readonly testId?: string;
  readonly style?: CSSProperties;
}): ReactElement => (
  <div
    role="img"
    aria-label={PLATFORM_LABEL[platform]}
    data-platform={platform}
    {...(testId === undefined ? {} : { 'data-testid': testId })}
    style={style}
  >
    {PLATFORM_ICON[platform]}
  </div>
);
