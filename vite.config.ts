/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// dashboard / graphics は NodeCG がバンドル直下の同名ディレクトリから配信するため、
// 面ごとに root と出力先を切り替えてビルドする(`vite build --mode <surface>`)。
// 出力は dist/ 配下へ集約し、dist/ 単体が完結した NodeCG bundle になるようにする。
//
// dashboard は status/master/schedule/timer/info-bar/layout/bgm の legacy を含む entry 構成。
// 配信進行 panel に timer-control を埋め込み、legacy URL は移行案内として維持する。
// graphics は waiting/single/race の 3 entry。aspect 切替は ?aspect= クエリで実現するため
// 物理 entry 数は 3 のままで、OBS scene の 5 種(waiting + single×2 + race×2)を URL パラメータで賄う。
type SurfaceConfig = {
  readonly root: string;
  readonly outDir: string;
  readonly entries?: readonly string[];
};

const surfaceBuild = {
  dashboard: {
    root: 'src/bundle/dashboard',
    outDir: 'dist/dashboard',
    entries: [
      'status',
      'master',
      'schedule',
      'timer',
      'info-bar',
      'layout',
      'bgm',
    ],
  },
  graphics: {
    root: 'src/bundle/graphics',
    outDir: 'dist/graphics',
    entries: ['waiting', 'single', 'race', 'kuro'],
  },
} as const satisfies Record<string, SurfaceConfig>;

// CI のランナーは CPU を予約せずノードを分け合うので、全コアを使うと job 同士で奪い合い時間切れになる。
const ciWorkerLimit = process.env['CI'] === undefined ? {} : { maxWorkers: 4 };

const isSurface = (mode: string): mode is keyof typeof surfaceBuild =>
  Object.hasOwn(surfaceBuild, mode);

export default defineConfig(async ({ mode }) => {
  const dashboardFonts: typeof import('@/bundle/dashboard/lib/dashboard-typography') =
    await import(fileURLToPath(new URL('src/bundle/dashboard/lib/dashboard-typography.ts', import.meta.url)));
  const broadcastFonts: typeof import('@/bundle/graphics/lib/broadcast-typography') =
    await import(fileURLToPath(new URL('src/bundle/graphics/lib/broadcast-typography.ts', import.meta.url)));
  const surfaceFontLinks = (surface: 'dashboard' | 'graphics'): string => {
    const typography = surface === 'dashboard'
      ? dashboardFonts.DashboardTypography : broadcastFonts.broadcastTypography;
    return [
      '<link rel="preconnect" href="https://fonts.googleapis.com" />',
      '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />',
      `<link href="${typography.stylesheetUrl}" rel="stylesheet" />`,
    ].join('\n    ');
  };
  const base = {
    plugins: [react()],
    // @/ エイリアスは tsconfig.json の paths から解決(Vite ネイティブ)。
    resolve: { tsconfigPaths: true },
    test: {
      environment: 'jsdom',
      include: ['src/**/*.test.{ts,tsx}'],
      // jsdom に無い DOM API を本番相当に補う (実装側へ環境分岐を持ち込まないため)。
      setupFiles: ['vitest.setup.ts'],
      passWithNoTests: true,
      ...ciWorkerLimit,
      coverage: {
        provider: 'v8',
        reporter: ['text', 'html'],
      },
    },
  } as const;

  if (!isSurface(mode)) {
    return base;
  }

  const surface = surfaceBuild[mode];
  // dashboard など多 panel 面は rollupOptions.input を name->html の dict で渡し、
  // html 数 = 出力数 となるようにする(emit ファイル名は input key を使う)。
  const multiInput =
    surface.entries === undefined
      ? undefined
      : Object.fromEntries(
          surface.entries.map((name) => [
            name,
            fileURLToPath(
              new URL(`${surface.root}/${name}.html`, import.meta.url),
            ),
          ]),
        );

  return {
    ...base,
    plugins: [...base.plugins, {
      name: 'surface-font-links',
      transformIndexHtml: (html: string): string =>
        html.replace('<!-- surface-font-links -->', surfaceFontLinks(mode)),
    }],
    root: surface.root,
    // NodeCG は graphics/dashboard を bundle-scoped パス配下から配信するため、
    // アセット参照を HTML からの相対(./assets/...)にして解決させる。
    base: './',
    build: {
      // 出力は dist/ 配下の面別ディレクトリ(root 外)へ書き出す。
      outDir: fileURLToPath(new URL(surface.outDir, import.meta.url)),
      emptyOutDir: true,
      ...(multiInput === undefined ? {} : { rollupOptions: { input: multiInput } }),
    },
  };
});
