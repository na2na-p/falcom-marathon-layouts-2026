// 16 進 6 桁まで型で縛ると組み合わせが膨大になり型検査が破綻するため、型は先頭の # までに留め、桁はテストで固定する。
type HexColor = `#${string}`;

// 配信レイアウトのデザイン上の基本 3 色。運営指定のカラーコードを 1 箇所で持ち、画面ごとに直書きしない。
export const DESIGN_PALETTE = {
  // 区切り線などのアクセント。
  orange: '#ff914d',
  // 文字・枠線・QR のドット。
  black: '#000000',
  // カード背景。
  cardCyan: '#73cdd1',
} as const satisfies Readonly<Record<string, HexColor>>;
