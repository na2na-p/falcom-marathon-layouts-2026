# サードパーティ表記

本リポジトリに同梱するアカウント表示用プラットフォームアイコン(`src/bundle/graphics/components/account-platform-icon.tsx`)について、由来と改変内容を記す。

## Twitch / YouTube / X アイコン

- 由来: [RTAinJapan/rtainjapan-layouts](https://github.com/RTAinJapan/rtainjapan-layouts) の `src/browser/graphics/images/icon/icon_twitch.svg` / `icon_youtube.svg` / `icon_x.svg`
- ライセンス: Apache License, Version 2.0 (<https://www.apache.org/licenses/LICENSE-2.0>)。全文の写しを [licenses/Apache-2.0.txt](licenses/Apache-2.0.txt) に同梱する。
- 改変内容: 上記 svg の色指定を単色化し、`fill="currentColor"` を指定して呼び出し側の文字色に追従するよう改変した(パス・図形の形状と viewBox は元のまま)。

## ニコニコアイコン

- 由来: [simple-icons](https://github.com/simple-icons/simple-icons) の `niconico` アイコン
- ライセンス: CC0 1.0 Universal (<https://creativecommons.org/publicdomain/zero/1.0/>)

## 商標について

Twitch・YouTube・ニコニコ動画・X(旧 Twitter)の各ロゴおよび名称は、それぞれの権利者の商標です。
