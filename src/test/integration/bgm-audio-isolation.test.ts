import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

// BGM 音声経路の隔離を静的に検証する import 監査。
// 音声の出口は待機画面のみ、が「待機のときだけ鳴る」の成立機構のため、
// waiting 以外のエントリ(単走・並走・dashboard・extension)から音声モジュール群へ
// 到達する import 経路が存在しないことをソース走査で強制する。
//
// 検査は @/ エイリアス import を辿る到達可能性(推移的)で行う。px-multiple-of-4 と同じく
// ソーステキスト走査ベースで、ビルド成果物ではなく実装の依存宣言そのものを固定する。

const SRC_ROOT = join(process.cwd(), 'src');

// 待機画面専用の音声モジュール群(graphics lib 内の bgm-* 実装)。
// bgm-caption-scroll-policy は表示(楽曲表記バー)用で音声経路ではないため対象外。
const AUDIO_MODULES: readonly string[] = [
  'src/bundle/graphics/lib/bgm-audio.ts',
  'src/bundle/graphics/lib/bgm-worklet-processor.ts',
  'src/bundle/graphics/lib/bgm-ring-buffer.ts',
  'src/bundle/graphics/lib/bgm-pcm.ts',
  'src/bundle/graphics/lib/bgm-connection.ts',
];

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

// @/ エイリアス import の specifier を集める(?worker&url 等のクエリは剥がす)。
const importedAliasPaths = (source: string): readonly string[] =>
  [...source.matchAll(/from\s+'(@\/[^']+)'/g)].flatMap((match) => {
    const specifier = match[1];
    if (specifier === undefined) return [];
    return [specifier.replace(/\?.*$/, '')];
  });

// '@/x/y' をリポジトリ相対の実ファイルパス('src/x/y.ts' | 'src/x/y.tsx')へ解決する。
const resolveAlias = (
  specifier: string,
  fileSet: ReadonlySet<string>,
): string | undefined => {
  const base = specifier.replace(/^@\//, 'src/');
  return [`${base}.ts`, `${base}.tsx`].find((candidate) =>
    fileSet.has(candidate),
  );
};

type ImportGraph = ReadonlyMap<string, readonly string[]>;

const buildImportGraph = (): ImportGraph => {
  const files = collectSourceFiles(SRC_ROOT).map((full) =>
    relative(process.cwd(), full),
  );
  const fileSet: ReadonlySet<string> = new Set(files);
  return new Map(
    files.map((file) => [
      file,
      importedAliasPaths(readFileSync(join(process.cwd(), file), 'utf8'))
        .map((specifier) => resolveAlias(specifier, fileSet))
        .flatMap((resolved) => (resolved === undefined ? [] : [resolved])),
    ]),
  );
};

// entry から到達可能なファイル集合(推移的閉包)。
const reachableFrom = (graph: ImportGraph, entry: string): ReadonlySet<string> => {
  const visit = (
    file: string,
    visited: ReadonlySet<string>,
  ): ReadonlySet<string> => {
    if (visited.has(file)) return visited;
    const next = new Set([...visited, file]);
    return (graph.get(file) ?? []).reduce<ReadonlySet<string>>(
      (acc, dep) => visit(dep, acc),
      next,
    );
  };
  return visit(entry, new Set());
};

const listEntries = (dir: string): readonly string[] =>
  readdirSync(join(process.cwd(), dir)).map((name) => `${dir}/${name}`);

describe('BGM 音声経路の隔離(import 監査)', () => {
  const graph = buildImportGraph();

  it('待機画面エントリだけが音声モジュール(bgm-audio)へ到達する(成立機構の確認)', () => {
    const reachable = reachableFrom(graph, 'src/bundle/graphics/entries/waiting.tsx');
    expect(reachable.has('src/bundle/graphics/lib/bgm-audio.ts')).toBe(true);
  });

  it('単走・並走のエントリから音声モジュール群へ到達しない', () => {
    ['src/bundle/graphics/entries/single.tsx', 'src/bundle/graphics/entries/race.tsx'].forEach(
      (entry) => {
        const reachable = reachableFrom(graph, entry);
        AUDIO_MODULES.forEach((audioModule) => {
          expect(
            reachable.has(audioModule),
            `${entry} から ${audioModule} へ import 経路があります`,
          ).toBe(false);
        });
      },
    );
  });

  it('dashboard の全エントリから音声モジュール群へ到達しない', () => {
    const entries = listEntries('src/bundle/dashboard/entries');
    expect(entries.length).toBeGreaterThan(0);
    entries.forEach((entry) => {
      const reachable = reachableFrom(graph, entry);
      AUDIO_MODULES.forEach((audioModule) => {
        expect(
          reachable.has(audioModule),
          `${entry} から ${audioModule} へ import 経路があります`,
        ).toBe(false);
      });
    });
  });

  it('extension から graphics の音声モジュール群へ到達しない(サーバ側は pcm-relay を使う)', () => {
    const reachable = reachableFrom(graph, 'src/bundle/extension/index.ts');
    AUDIO_MODULES.forEach((audioModule) => {
      expect(
        reachable.has(audioModule),
        `extension から ${audioModule} へ import 経路があります`,
      ).toBe(false);
    });
  });

  it('音声モジュールを import する実装ファイルは waiting エントリと音声モジュール群自身に限られる', () => {
    const importers = [...graph.entries()]
      .filter(([, deps]) =>
        deps.some((dep) => AUDIO_MODULES.includes(dep)),
      )
      .map(([file]) => file)
      .toSorted();
    const allowed = [
      'src/bundle/graphics/entries/waiting.tsx',
      ...AUDIO_MODULES,
    ];
    importers.forEach((importer) => {
      expect(
        allowed.includes(importer),
        `${importer} が音声モジュールを import しています(許可: waiting エントリのみ)`,
      ).toBe(true);
    });
  });
});
