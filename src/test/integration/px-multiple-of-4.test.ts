import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

// CSS 設計グリッド: 全 px 値を 4 の倍数に統一する (4/8/12/16/20/24/32/40/48/...) ことを
// テストで強制する。デザインシステム consistency を維持するため、padding / margin / gap /
// width / height / font-size / border-radius / box-shadow offset / 絶対 positioning 等の
// px 数値は常に 4 の倍数を選ぶ。
//
// 例外: hairline 〜 thin accent の border-width (1px / 2px / 3px) は文字通り「線の太さ」を
// 表現するため 4 の倍数化が視覚的に過剰になるため除外する。border の右辺キーワード
// (solid/dashed/dotted/double/groove/ridge/inset/outset) 直前にある px 値が border-width。

const SRC_ROOT = join(process.cwd(), 'src');
const PX_RE = /(\d+(?:\.\d+)?)px/g;
const BORDER_STYLE_KEYWORDS = [
  'solid',
  'dashed',
  'dotted',
  'double',
  'groove',
  'ridge',
  'inset',
  'outset',
];
const BORDER_KEYWORD_RE = new RegExp(
  `^\\s+(?:${BORDER_STYLE_KEYWORDS.join('|')})\\b`,
);

// デザインの指定値は 4px グリッドより優先する。許可は座標表に対応する値と
// その値を描画する graphics 実装だけに閉じ、他の非グリッド値は失敗させる。
const DESIGN_MEASURED_PX = new Set([
  'bundle/graphics/components/design-card.tsx:3.536px',
  'bundle/graphics/components/design-card.tsx:10px',
  'bundle/graphics/components/design-info-bar.tsx:41px',
  'bundle/graphics/screens/waiting-screen.tsx:30.6666px',
]);

const collectSourceFiles = (root: string): readonly string[] => {
  const walk = (dir: string): readonly string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) return walk(full);
      if (/\.(?:ts|tsx)$/.test(name) && !/\.test\.(?:ts|tsx)$/.test(name)) {
        return [full];
      }
      return [];
    });
  return walk(root);
};

// border-width 例外判定: 1〜3px は border 系プロパティでのみ許容する。
// マッチ位置の直後に空白 + style キーワードが来るとき (`1px solid ...`) を border-width とみなす。
const isBorderWidth = (line: string, indexAfterPx: number): boolean => {
  const tail = line.slice(indexAfterPx);
  return BORDER_KEYWORD_RE.test(tail);
};

const isDesignMeasuredPx = (path: string, value: string): boolean =>
  DESIGN_MEASURED_PX.has(`${relative(SRC_ROOT, path)}:${value}`);

type Violation = {
  readonly file: string;
  readonly line: number;
  readonly value: string;
  readonly snippet: string;
};

const auditLine = (
  path: string,
  line: string,
  lineIdx: number,
): readonly Violation[] =>
  [...line.matchAll(PX_RE)].flatMap((match): readonly Violation[] => {
    const value = Number.parseFloat(match[1] ?? '0');
    if (value % 4 === 0) return [];
    if (value <= 3 && isBorderWidth(line, match.index + match[0].length)) {
      return [];
    }
    if (isDesignMeasuredPx(path, match[0])) return [];
    return [
      {
        file: relative(SRC_ROOT, path),
        line: lineIdx + 1,
        value: match[0],
        snippet: line.trim(),
      },
    ];
  });

const auditFile = (path: string): readonly Violation[] =>
  readFileSync(path, 'utf8')
    .split('\n')
    .flatMap((line, lineIdx) => auditLine(path, line, lineIdx));

describe('px は 4 の倍数で統一されている (border-width 1〜3px のみ例外)', () => {
  it('src 配下の全 .ts/.tsx で 4 倍数違反が 0 件', () => {
    const files = collectSourceFiles(SRC_ROOT);
    const allViolations = files.flatMap((f) => auditFile(f));
    if (allViolations.length > 0) {
      const report = allViolations
        .map((v) => `  ${v.file}:${v.line} → ${v.value}: ${v.snippet}`)
        .join('\n');
      throw new Error(
        `4 の倍数でない px が ${allViolations.length} 件見つかった:\n${report}`,
      );
    }
    expect(allViolations).toHaveLength(0);
  });
});
