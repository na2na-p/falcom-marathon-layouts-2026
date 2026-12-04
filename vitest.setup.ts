// jsdom は FontFaceSet (document.fonts) を実装しないため、Web フォント読込み完了を待つ実装が
// テスト環境で参照できずに落ちる。本番の描画環境 (OBS browser source = Chromium) には存在する
// API なので、実装側に環境分岐を持たせず、テスト環境側へ「読込み完了済み」の最小スタブを与える。
//
// 本ファイルを src 配下に置かないのは、テスト環境の bootstrap がアプリ実装の不変条件
// (破壊的操作の禁止) の対象外だからで、vite.config.ts と同じくハーネス設定として扱う。
Object.defineProperty(document, 'fonts', {
  value: { ready: Promise.resolve() },
  configurable: true,
});
