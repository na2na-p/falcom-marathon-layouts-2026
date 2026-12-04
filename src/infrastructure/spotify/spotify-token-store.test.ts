import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { isErr, isOk } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import type { MutableRef } from '@/infrastructure/mutable-state-cell';
import type {
  SpotifyTokenSnapshot,
} from '@/infrastructure/spotify/spotify-token-store';
import { createSpotifyTokenStore } from '@/test/helpers/spotify-token-store-fs-mocks';
import type { SpotifyTokenFileSystem } from '@/test/helpers/spotify-token-store-fs-mocks';


// 架空のトークン値(実在のトークンは決してテストに書かない)。
const SNAPSHOT: SpotifyTokenSnapshot = {
  accessToken: 'fake-access-token',
  accessTokenExpiresAt: '2026-07-25T12:00:00.000Z',
  refreshToken: 'fake-refresh-token',
  authorizedAt: '2026-07-25T11:00:00.000Z',
};

// 呼び出し順を記録する in-memory fs。tmp への書込 → rename の順序と mode を観測する。
const buildFakeFs = (
  initial: ReadonlyMap<string, string> = new Map(),
): {
  readonly fileSystem: SpotifyTokenFileSystem;
  readonly calls: () => readonly string[];
  readonly files: () => ReadonlyMap<string, string>;
  readonly modes: () => ReadonlyMap<string, number>;
} => {
  const filesRef: MutableRef<ReadonlyMap<string, string>> = {
    current: new Map(initial),
  };
  const modesRef: MutableRef<ReadonlyMap<string, number>> = {
    current: new Map(),
  };
  const callsRef: MutableRef<readonly string[]> = { current: [] };
  const record = (label: string): void => {
    // eslint-disable-next-line functional/immutable-data -- test fixture: 呼び出し順の観察ログ累積
    callsRef.current = [...callsRef.current, label];
  };
  const putFile = (path: string, data: string): void => {
    // eslint-disable-next-line functional/immutable-data -- test fixture: in-memory fs の非破壊更新
    filesRef.current = new Map([...filesRef.current, [path, data]]);
  };

  const fileSystem: SpotifyTokenFileSystem = {
    readFile: (path) => {
      record(`readFile:${path}`);
      const found = filesRef.current.get(path);
      return found === undefined
        ? Promise.reject(new Error('ENOENT'))
        : Promise.resolve(found);
    },
    writeFile: (path, data, options) => {
      record(`writeFile:${path}`);
      putFile(path, data);
      // eslint-disable-next-line functional/immutable-data -- test fixture: mode の記録
      modesRef.current = new Map([...modesRef.current, [path, options.mode]]);
      return Promise.resolve();
    },
    rename: (from, to) => {
      record(`rename:${from}->${to}`);
      const found = filesRef.current.get(from);
      if (found === undefined) return Promise.reject(new Error('ENOENT'));
      putFile(to, found);
      // eslint-disable-next-line functional/immutable-data -- test fixture: rename 元を削除した Map へ差し替え
      filesRef.current = new Map(
        [...filesRef.current].filter(([key]) => key !== from),
      );
      return Promise.resolve();
    },
    rm: (path) => {
      record(`rm:${path}`);
      // eslint-disable-next-line functional/immutable-data -- test fixture: 削除後の Map へ差し替え
      filesRef.current = new Map(
        [...filesRef.current].filter(([key]) => key !== path),
      );
      return Promise.resolve();
    },
    mkdir: (path) => {
      record(`mkdir:${path}`);
      return Promise.resolve();
    },
  };

  return {
    fileSystem,
    calls: (): readonly string[] => callsRef.current,
    files: (): ReadonlyMap<string, string> => filesRef.current,
    modes: (): ReadonlyMap<string, number> => modesRef.current,
  };
};

describe('createSpotifyTokenStore', () => {
  describe('save', () => {
    it('tmp ファイルへ書いてから rename する(atomic write)', async () => {
      const fake = buildFakeFs();
      const store = createSpotifyTokenStore(
        '/db/spotify-tokens.json',
        fake.fileSystem,
        {
          errorReporter: NOOP_ERROR_REPORTER,
        },
      );

      const result = await store.save(SNAPSHOT);

      expect(isOk(result)).toBe(true);
      expect(fake.calls()).toEqual([
        'mkdir:/db',
        'writeFile:/db/spotify-tokens.json.tmp',
        'rename:/db/spotify-tokens.json.tmp->/db/spotify-tokens.json',
      ]);
      // rename 後に tmp は残らない。
      expect(fake.files().has('/db/spotify-tokens.json.tmp')).toBe(false);
      expect(fake.files().get('/db/spotify-tokens.json')).toBe(
        JSON.stringify(SNAPSHOT),
      );
    });

    it('mode 0600 で書き込む(所有者以外に読ませない)', async () => {
      const fake = buildFakeFs();
      const store = createSpotifyTokenStore(
        '/db/spotify-tokens.json',
        fake.fileSystem,
        {
          errorReporter: NOOP_ERROR_REPORTER,
        },
      );

      await store.save(SNAPSHOT);

      expect(fake.modes().get('/db/spotify-tokens.json.tmp')).toBe(0o600);
    });

    it('実ファイルへ保存すると 0600 のパーミッションになり load で往復できる', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'spotify-token-store-'));
      const filePath = join(dir, 'spotify-tokens.json');
      const store = createSpotifyTokenStore(filePath, undefined, { errorReporter: NOOP_ERROR_REPORTER });

      const saved = await store.save(SNAPSHOT);
      expect(isOk(saved)).toBe(true);

      const stats = await stat(filePath);
      // 下位 9 bit(所有者/グループ/その他の rwx)だけを見る。
      expect(stats.mode & 0o777).toBe(0o600);
      expect(await store.load()).toEqual(SNAPSHOT);
    });

    it('書込が失敗したら EXTERNAL を返しトークン値をメッセージに含めない', async () => {
      const fake = buildFakeFs();
      const failing: SpotifyTokenFileSystem = {
        ...fake.fileSystem,
        writeFile: vi.fn(() => Promise.reject(new Error('EACCES'))),
      };
      const store = createSpotifyTokenStore('/db/spotify-tokens.json', failing, { errorReporter: NOOP_ERROR_REPORTER });

      const result = await store.save(SNAPSHOT);

      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('EXTERNAL');
      expect(result.error.message).not.toContain(SNAPSHOT.accessToken);
      expect(result.error.message).not.toContain(SNAPSHOT.refreshToken);
    });
  });

  describe('load', () => {
    it('ファイルが無ければ未認可(undefined)を返す(throw しない)', async () => {
      const store = createSpotifyTokenStore(
        '/db/spotify-tokens.json',
        buildFakeFs().fileSystem,{ errorReporter: NOOP_ERROR_REPORTER }
      );

      await expect(store.load()).resolves.toBeUndefined();
    });

    it('壊れた JSON は未認可(undefined)扱いにする', async () => {
      const fake = buildFakeFs(
        new Map([['/db/spotify-tokens.json', '{ "accessToken": ']]),
      );
      const store = createSpotifyTokenStore(
        '/db/spotify-tokens.json',
        fake.fileSystem,
        {
          errorReporter: NOOP_ERROR_REPORTER,
        },
      );

      await expect(store.load()).resolves.toBeUndefined();
    });

    it('必須フィールドを欠く JSON は未認可(undefined)扱いにする', async () => {
      const fake = buildFakeFs(
        new Map([
          ['/db/spotify-tokens.json', JSON.stringify({ accessToken: 'x' })],
        ]),
      );
      const store = createSpotifyTokenStore(
        '/db/spotify-tokens.json',
        fake.fileSystem,
        {
          errorReporter: NOOP_ERROR_REPORTER,
        },
      );

      await expect(store.load()).resolves.toBeUndefined();
    });

    it('実ファイルが壊れていても未認可扱いで継続する', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'spotify-token-store-'));
      const filePath = join(dir, 'spotify-tokens.json');
      await writeFile(filePath, 'not json at all', { mode: 0o600 });
      const store = createSpotifyTokenStore(filePath, undefined, { errorReporter: NOOP_ERROR_REPORTER });

      await expect(store.load()).resolves.toBeUndefined();
      // 破損ファイルは読み捨てるだけで消さない(調査のため原本を残す)。
      expect(await readFile(filePath, 'utf-8')).toBe('not json at all');
    });
  });

  describe('clear', () => {
    it('ファイルを削除する', async () => {
      const fake = buildFakeFs(
        new Map([['/db/spotify-tokens.json', JSON.stringify(SNAPSHOT)]]),
      );
      const store = createSpotifyTokenStore(
        '/db/spotify-tokens.json',
        fake.fileSystem,
        {
          errorReporter: NOOP_ERROR_REPORTER,
        },
      );

      const result = await store.clear();

      expect(isOk(result)).toBe(true);
      expect(fake.files().has('/db/spotify-tokens.json')).toBe(false);
      await expect(store.load()).resolves.toBeUndefined();
    });

    it('削除が失敗したら EXTERNAL を返す', async () => {
      const fake = buildFakeFs();
      const failing: SpotifyTokenFileSystem = {
        ...fake.fileSystem,
        rm: vi.fn(() => Promise.reject(new Error('EPERM'))),
      };
      const store = createSpotifyTokenStore('/db/spotify-tokens.json', failing, { errorReporter: NOOP_ERROR_REPORTER });

      const result = await store.clear();

      expect(isErr(result)).toBe(true);
      if (!isErr(result)) return;
      expect(result.error.code).toBe('EXTERNAL');
    });
  });
});
