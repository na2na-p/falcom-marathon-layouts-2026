import { defineConfig } from 'tsup';

// NodeCG extension は Node 上で動作するため Node 向けにバンドルする。
// 出力は dist/extension/index.js(NodeCG が bundle 直下から読み込むエントリ位置)。
export default defineConfig({
  entry: { index: 'src/bundle/extension/index.ts' },
  outDir: 'dist/extension',
  // ESM(package.json "type": "module" / NodeCG の ESM extension 規約=default export に整合)。
  format: ['esm'],
  platform: 'node',
  target: 'node26',
  sourcemap: true,
  clean: true,
  tsconfig: 'tsconfig.json',
});
