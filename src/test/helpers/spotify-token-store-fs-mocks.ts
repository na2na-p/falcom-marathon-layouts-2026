import * as fs from 'node:fs/promises';

import { afterEach, vi } from 'vitest';

import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import * as tokenStore from '@/infrastructure/spotify/spotify-token-store';

vi.mock('node:fs/promises', { spy: true });
afterEach(() => {
  [fs.readFile, fs.writeFile, fs.rename, fs.rm, fs.mkdir].forEach((operation) => {
    vi.mocked(operation).mockRestore();
  });
});

export type SpotifyTokenFileSystem = {
  readonly readFile: (path: string) => Promise<string>;
  readonly writeFile: (path: string, data: string, options: { readonly mode: number }) => Promise<void>;
  readonly rename: (from: string, to: string) => Promise<void>;
  readonly rm: (path: string) => Promise<void>;
  readonly mkdir: (path: string) => Promise<void>;
};

export const createSpotifyTokenStore = (
  filePath: string,
  fileSystem: SpotifyTokenFileSystem | undefined,
  deps: ErrorReportingDeps,
): tokenStore.SpotifyTokenStore => {
  if (fileSystem !== undefined) {
    vi.mocked(fs.readFile).mockImplementation(async (path) => {
      if (typeof path !== 'string') throw new Error('想定外のファイルパス');
      return fileSystem.readFile(path);
    });
    vi.mocked(fs.writeFile).mockImplementation(async (path, data, options) => {
      if (typeof path !== 'string' || typeof data !== 'string' || typeof options !== 'object'
        || options === null || !('mode' in options) || typeof options.mode !== 'number') {
        throw new Error('想定外の書込形式');
      }
      return fileSystem.writeFile(path, data, { mode: options.mode });
    });
    vi.mocked(fs.rename).mockImplementation(async (from, to) => {
      if (typeof from !== 'string' || typeof to !== 'string') throw new Error('想定外のファイルパス');
      return fileSystem.rename(from, to);
    });
    vi.mocked(fs.rm).mockImplementation(async (path) => {
      if (typeof path !== 'string') throw new Error('想定外のファイルパス');
      return fileSystem.rm(path);
    });
    vi.mocked(fs.mkdir).mockImplementation(async (path) => {
      if (typeof path !== 'string') throw new Error('想定外のファイルパス');
      await fileSystem.mkdir(path);
      return undefined;
    });
  }
  return tokenStore.createSpotifyTokenStore(filePath, deps);
};
