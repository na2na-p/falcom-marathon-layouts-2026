import * as NodeSentry from '@sentry/node';
import * as BrowserSentry from '@sentry/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSentryErrorReporter } from '@/infrastructure/error-reporting/sentry-error-reporter';
import { PUBLIC_MESSAGE } from '@/test/helpers/sentry-fixture';

vi.mock('@sentry/node', { spy: true });
vi.mock('@sentry/react', { spy: true });

const config = { dsn: 'https://public@example.invalid/1', environment: 'staging', release: 'test-release' };
const uuid = '550e8400-e29b-41d4-a716-446655440000';
const longFunction = 'pneumonoultramicroscopicsilicovolcanoconiosis';
// 秘密値の検査ツールが実物の JWT と誤検出しないよう、リテラルを分けて組み立てる。
const JWT_SAMPLE = ['eyJhbGciOiJub25l', 'eyJzdWIiOiJ0ZXN0In0', 'signature'].join('.');

const keys = [
  'code', 'access_token', 'refresh_token', 'id_token', 'token', 'client_secret', 'secret',
  'password', 'api_key', 'apikey', 'authorization', 'private_key', 'assertion', 'code_verifier', 'subject_token',
  'refreshToken', 'accessToken', 'idToken', 'clientSecret', 'apiKey', 'privateKey', 'codeVerifier', 'subjectToken',
  'ACCESS-TOKEN', 'REFRESH-TOKEN', 'ID-TOKEN', 'CLIENT-SECRET', 'API-KEY', 'PRIVATE-KEY',
  'CODE-VERIFIER', 'SUBJECT-TOKEN',
];
const keyedCases = keys.flatMap((key, index) => [
  { input: `${key}=equalsSecret${index}`, removed: `equalsSecret${index}`, kept: `${key}=[REDACTED]`, fields: {} },
  { input: `${key}: colonSecret${index}`, removed: `colonSecret${index}`, kept: `${key}: [REDACTED]`, fields: {} },
  { input: `{"${key}":"jsonSecret${index}"}`, removed: `jsonSecret${index}`,
    kept: `"${key}":"[REDACTED]"`, fields: {} },
  { input: `{"${key}":bareSecret${index}}`, removed: `bareSecret${index}`,
    kept: `"${key}":[REDACTED]`, fields: {} },
  { input: `{"${key}":${987650000 + index}}`, removed: `${987650000 + index}`,
    kept: `"${key}":[REDACTED]`, fields: {} },
  { input: `\\"${key}\\":\\"escapedSecret${index}\\"`, removed: `escapedSecret${index}`,
    kept: `"${key}":"[REDACTED]"`, fields: {} },
  { input: PUBLIC_MESSAGE, fields: { [key]: `fieldSecret${index}` }, removed: `fieldSecret${index}`,
    kept: PUBLIC_MESSAGE },
]);
const textCases = [
  { input: `oversizedUniqueSecret${'x'.repeat(4096)}`,
    removed: 'oversizedUniqueSecret', kept: '[REDACTED:oversized]' },
  { input: 'OAuth code=abc123', removed: 'abc123', kept: 'OAuth code=[REDACTED]' },
  { input: '{"refresh_token":"abcdefghijklmnopqrstuvwxyz"}',
    removed: 'abcdefghijklmnopqrstuvwxyz', kept: '"refresh_token":"[REDACTED]"' },
  { input: '\\"refresh_token\\":\\"ABCDEFGHIJKLMNOPQRSTUVWXYZ\\"',
    removed: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', kept: '"refresh_token":"[REDACTED]"' },
  { input: '{"code":123456}', removed: '123456', kept: '"code":[REDACTED]' },
  { input: '{"token":726483951}', removed: '726483951', kept: '"token":[REDACTED]' },
  { input: 'access%5Ftoken=bodySecret', removed: 'bodySecret', kept: 'access_token=[REDACTED]' },
  { input: 'code: 1', removed: '', kept: 'code: [REDACTED]' },
  { input: '"code":"12345"', removed: '12345', kept: '"code":"[REDACTED]"' },
  { input: 'access_token: short', removed: 'short', kept: 'access_token: [REDACTED]' },
  { input: `JWT ${JWT_SAMPLE}`, removed: JWT_SAMPLE, kept: 'JWT [REDACTED]' },
  { input: 'Google ya29.accessOnlyLetters', removed: 'ya29.accessOnlyLetters', kept: 'Google [REDACTED]' },
  { input: 'Refresh 1//refreshOnlyLetters', removed: '1//refreshOnlyLetters', kept: 'Refresh [REDACTED]' },
  { input: ['PEM -----BEGIN', 'PRIVATE KEY-----\nprivateMaterial\n-----END', 'PRIVATE KEY----- public'].join(' '),
    removed: 'privateMaterial', kept: 'PEM [REDACTED] public' },
  { input: ['PEM -----BEGIN RSA', 'PRIVATE KEY-----unterminatedMaterial'].join(' '),
    removed: 'unterminatedMaterial', kept: 'PEM [REDACTED]' },
  { input: 'Bearer bearerOnlyLetters', removed: 'bearerOnlyLetters', kept: 'Bearer [REDACTED]' },
  { input: 'Basic c2VwYXJhdGVCYXNpYw==', removed: 'c2VwYXJhdGVCYXNpYw==', kept: 'Basic [REDACTED]' },
  { input: 'https://example.invalid/path?code=querySecret#fragment',
    removed: 'querySecret', kept: 'https://example.invalid/path' },
  { input: 'url=https://anotherUser:prefixedPassword@example.invalid/path?prefixedQuery',
    removed: 'prefixedPassword', kept: 'url=https://[REDACTED]@example.invalid/path' },
  { input: 'https://example.invalid/path#fragmentSecret',
    removed: 'fragmentSecret', kept: 'https://example.invalid/path' },
  { input: 'https://user:userInfoSecret@example.invalid/path',
    removed: 'userInfoSecret', kept: 'https://[REDACTED]@example.invalid/path' },
  { input: 'opaque AaBbCcDdEeFfGgHhIiJjKkLlMmNnOoPp1',
    removed: 'AaBbCcDdEeFfGgHhIiJjKkLlMmNnOoPp1', kept: 'opaque [REDACTED]' },
  { input: '%E6%97%A5%E6%9C%AC%E8%AA%9E %ZZ %5F%FF', removed: '', kept: '日本語 %ZZ _%FF' },
  { input: 'access%255Ftoken=doubleEncoded', removed: '', kept: 'access%5Ftoken=doubleEncoded' },
  ...[
    PUBLIC_MESSAGE, '再接続に失敗しました', `gameId=${uuid}`, `"gameId":"${uuid}"`,
    `ゲーム ${uuid} を表示`, 'status 503', 'playback state=playing', longFunction,
  ].map((input) => ({ input, removed: '', kept: input })),
];
const cases = [...keyedCases, ...textCases.map((entry) => ({ ...entry, fields: {} }))];

describe.each(['server', 'dashboard', 'graphics'] as const)('%s の実 SDK による秘密値の除去', (surface) => {
  afterEach(async () => {
    await NodeSentry.close(2000);
    await BrowserSentry.close(2000);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('契約表の秘密値を封筒から消し、公開情報と診断情報を残す', async () => {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(0);
    const sdk = surface === 'server' ? NodeSentry : BrowserSentry;
    const send = vi.fn(() => Promise.resolve({}));
    const transport = (): { readonly send: typeof send; readonly flush: () => Promise<boolean> } => ({
      send, flush: () => Promise.resolve(true),
    });
    if (surface === 'server') {
      const { init } = await vi.importActual<typeof NodeSentry>('@sentry/node');
      vi.mocked(NodeSentry.init).mockImplementation((options) => init({ ...options, transport }));
    } else {
      const { init } = await vi.importActual<typeof BrowserSentry>('@sentry/react');
      vi.mocked(BrowserSentry.init).mockImplementation((options) => init({ ...options, transport }));
    }
    const watch = surface === 'dashboard'
      ? (await import('@/bundle/dashboard/lib/sentry-client')).watchSentryClientConfig
      : (await import('@/bundle/graphics/lib/sentry-client')).watchSentryClientConfig;
    using owner = surface === 'server'
      ? createSentryErrorReporter(config, vi.fn())
      : watch({ value: config, on: vi.fn(), off: vi.fn() });
    for (const [index, entry] of cases.entries()) {
      vi.setSystemTime(index * 5 * 60 * 1000);
      sdk.captureEvent({
        tags: { source: `case-${index}` },
        contexts: { diagnostic: entry.fields, trace: {
          trace_id: 'aabbccdd00112233445566778899aabb', span_id: 'aabbccdd00112233',
        } },
        exception: { values: [{
          type: 'Error', value: entry.input,
          stacktrace: { frames: [{ filename: 'app.js', function: longFunction }] },
        }] },
      });
      expect(await sdk.flush(2000)).toBe(true);
      const serialized = JSON.stringify(send.mock.calls.at(-1));
      expect(send, entry.input).toHaveBeenCalledTimes(index + 1);
      if (entry.removed !== '') expect(serialized, entry.input).not.toContain(entry.removed);
      expect(serialized, entry.input).toContain(JSON.stringify(entry.kept).slice(1, -1));
      expect(serialized).toContain(longFunction);
      expect(serialized).toContain('test-release');
      expect(serialized).toContain('staging');
      expect(serialized).toContain(`case-${index}`);
      expect(serialized).toContain('aabbccdd00112233445566778899aabb');
      expect(serialized).toMatch(/"event_id":"[a-f0-9]{32}"/);
    }
    const paths = [
      'https://cdn.example.invalid/assets/app-A1b2.js',
      '/srv/assets/app-A1b2.js', 'assets/app-A1b2.js', `assets/${uuid}.js`,
    ] as const;
    sdk.withScope((scope) => {
      scope.addEventProcessor((event) => ({
        ...event,
        exception: { values: [{ type: 'Error', stacktrace: { frames: [{
          filename: `${paths[0]}?code=frameSecret#fragment`, debug_id: uuid,
        }] } }] },
      }));
      sdk.captureEvent({
        tags: { source: '診断項目' },
        debug_meta: { images: paths.map((path) => ({
          type: 'sourcemap', debug_id: uuid, code_file: `${path}?code=mapSecret#fragment`,
        })) },
        fingerprint: ['{{ default }}', '配信エラー', 'token=fingerprintSecret'],
        dist: 'build-123 token=distSecret',
        transaction: '配信画面 password=transactionSecret',
        server_name: 'stream-host-01 secret=serverSecret',
        modules: { app: '1.2.3', token: 'moduleSecret' },
        threads: { values: [{ id: 1, name: '配信 Bearer threadSecret' }] },
      });
    });
    expect(await sdk.flush(2000)).toBe(true);
    expect(send).toHaveBeenCalledTimes(cases.length + 1);
    expect(send).toHaveBeenLastCalledWith([
      expect.any(Object), [[{ type: 'event' }, expect.objectContaining({
        debug_meta: { images: [...paths, paths[0]].map((path) => ({
          type: 'sourcemap', debug_id: uuid, code_file: path,
        })) },
        exception: { values: [{ type: 'Error', stacktrace: { frames: [{ filename: paths[0] }] } }] },
        fingerprint: ['{{ default }}', '配信エラー', 'token=[REDACTED]'],
        dist: 'build-123 token=[REDACTED]',
        transaction: '配信画面 password=[REDACTED]',
        server_name: 'stream-host-01 secret=[REDACTED]',
        modules: { app: '1.2.3', token: '[REDACTED]' },
        threads: { values: [{ id: 1, name: '配信 Bearer [REDACTED]' }] },
      })]],
    ]);
    owner[Symbol.dispose]();
  });
});
