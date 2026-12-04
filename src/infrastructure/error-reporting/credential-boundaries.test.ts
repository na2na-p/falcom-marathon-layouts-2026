import { describe, expect, it, vi } from 'vitest';

import type { ErrorReporter } from '@/infrastructure/error-reporting/error-reporter';
import { createLiveMirrorGateway } from '@/infrastructure/live-mirror/google-sheets-live-mirror-gateway';
import { createMasterCatalogGateway } from '@/infrastructure/master-catalog/google-sheets-master-catalog-gateway';
import { createSpotifyTokenStore } from '@/test/helpers/spotify-token-store-fs-mocks';

class LibraryError extends Error {
  readonly status = 503;
  readonly code = 'ECONNRESET';
  readonly config: { readonly headers: { readonly Authorization: string } };
  readonly response: { readonly data: string; readonly status: number };
  readonly fileContent: string;

  constructor(secrets: readonly string[]) {
    super(secrets[0], { cause: new Error(secrets[1]) });
    this.config = { headers: { Authorization: secrets[2] ?? '' } };
    this.response = { data: secrets[3] ?? '', status: 503 };
    this.fileContent = secrets[4] ?? '';
  }
}

const producers = [
  {
    operation: 'master-catalog-gateway',
    invoke: (cause: Readonly<LibraryError>, errorReporter: ErrorReporter): Promise<unknown> =>
      createMasterCatalogGateway(() => Promise.reject(cause), {
        maxAttempts: 1, baseDelayMs: 0, errorReporter,
      }).fetchMaster(),
  },
  {
    operation: 'live-mirror-gateway',
    invoke: (cause: Readonly<LibraryError>, errorReporter: ErrorReporter): Promise<unknown> =>
      createLiveMirrorGateway(() => Promise.reject(cause), {
        maxAttempts: 1, baseDelayMs: 0, errorReporter,
      }).mirror([]),
  },
  {
    operation: 'spotify-token-save',
    invoke: (cause: Readonly<LibraryError>, errorReporter: ErrorReporter): Promise<unknown> =>
      createSpotifyTokenStore('/tokens.json', {
        readFile: () => Promise.resolve(cause.fileContent),
        mkdir: () => Promise.resolve(),
        writeFile: (_path, data) => Promise.reject(new LibraryError([
          cause.message, cause.cause instanceof Error ? cause.cause.message : '',
          cause.config.headers.Authorization, cause.response.data, data,
        ])),
        rename: () => Promise.resolve(), rm: () => Promise.resolve(),
      }, { errorReporter }).save({
        accessToken: cause.fileContent, refreshToken: cause.fileContent,
        authorizedAt: '', accessTokenExpiresAt: '',
      }),
  },
];

describe('資格情報を扱う生成元の通知契約', () => {
  it.each(producers)('$operation は元例外を捨て、操作名と status と許可コードだけを報告する', async (producer) => {
    const secrets = ['message', 'cause', 'header', 'response', 'file'].map(
      (field) => `${producer.operation}-${field}-uniqueSecret`,
    );
    const cause = new LibraryError(secrets);
    const report = vi.fn<(error: unknown, source: string) => void>();
    await producer.invoke(cause, { report });
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.any(Error), producer.operation);
    const reported = report.mock.calls[0]?.[0];
    expect(reported).not.toBe(cause);
    expect(reported).toBeInstanceOf(Error);
    if (!(reported instanceof Error)) throw new Error('通知された例外がありません');
    expect(reported).not.toHaveProperty('cause');
    expect(reported.message).toContain(producer.operation);
    expect(reported.message).toContain('status 503');
    expect(reported.message).toContain('ECONNRESET');
    const text = JSON.stringify(Object.getOwnPropertyDescriptors(reported));
    secrets.forEach((secret) => { expect(text).not.toContain(secret); });
    expect(reported).not.toHaveProperty('config');
    expect(reported).not.toHaveProperty('response');
  });
});
