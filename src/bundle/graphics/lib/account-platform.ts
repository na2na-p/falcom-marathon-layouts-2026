import type { STREAMING_PLATFORMS } from '@/bundle/graphics/lib/streaming-account-notation';

// 出演者のアカウント表示に使う「プラットフォーム」の全体集合。配信先(STREAMING_PLATFORMS)に
// X を加えたもので、アイコン表(account-platform-icon.tsx)のキー集合として使う。
//
// Why not: STREAMING_PLATFORMS 自体には 'x' を足さない。streaming-account-notation.ts の
// PLATFORM_PREFIX は STREAMING_PLATFORMS から動的に生成されるため、'x' を足すと
// `x:handle` 記法が配信先の prefix 記法として受理されてしまう。X は配信先ではなく、
// 常に performer.x から独立に読むアカウントなので、両者の集合を混ぜてはいけない。
export type AccountPlatform = (typeof STREAMING_PLATFORMS)[number] | 'x';
