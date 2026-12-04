import * as Sentry from '@sentry/react';
import type { ReactNode } from 'react';
import { Component, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SentryClientConfigDTO } from '@/application/sentry-client-config-contract';
import { createSecretError, PUBLIC_MESSAGE, SECRET_MARKER, secretEventData } from '@/test/helpers/sentry-fixture';
import { createNamedReplicantCells, createNamedReplicantDeclaration } from '@/test/named-replicant-store';

vi.mock('@sentry/react', { spy: true });

const config = { dsn: 'https://public@example.invalid/1', environment: 'staging', release: 'test-release' };

class Boundary extends Component<{ readonly children: ReactNode }, { readonly failed: boolean }> {
  override readonly state = { failed: false };
  static getDerivedStateFromError(): { readonly failed: boolean } { return { failed: true }; }
  override render(): ReactNode { return this.state.failed ? <span>失敗</span> : this.props.children; }
}

const Broken = (): ReactNode => { throw createSecretError(); };
const DelayedFailure = (): ReactNode => {
  const [failed, setFailed] = useState(false);
  return failed ? <Broken /> : <button onClick={() => { setFailed(true); }}>初期描画</button>;
};

const mountFixture = (value: SentryClientConfigDTO | undefined): {
  readonly on: ReturnType<typeof vi.fn<
    (event: 'change', handler: (next: SentryClientConfigDTO | undefined) => void) => void
  >>;
  readonly off: ReturnType<typeof vi.fn>;
  readonly [Symbol.dispose]: () => void;
} => {
  const container = document.createElement('div');
  container.setAttribute('id', 'root');
  document.body.append(container);
  const cells = createNamedReplicantCells({ sentryClientConfig: value });
  const { on, off } = cells.sentryClientConfig;
  const declaration = createNamedReplicantDeclaration(cells);
  vi.stubGlobal('nodecg', { Replicant: declaration.declare });
  return {
    on, off,
    [Symbol.dispose]: (): void => {
      window.dispatchEvent(new Event('pagehide'));
      container.remove();
    },
  };
};

describe.each(['dashboard', 'graphics'] as const)('%s の実 React と実 SDK の境界', (surface) => {
  beforeEach(() => { vi.resetModules(); });
  afterEach(async () => {
    await Sentry.close(2000);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const loadMount = async (): Promise<(node: ReactNode) => void> => surface === 'dashboard'
    ? (await import('@/bundle/dashboard/lib/mount-panel')).mountPanel
    : (await import('@/bundle/graphics/lib/mount-screen')).mountScreen;

  it.each([
    { enabled: false, recoverable: false }, { enabled: true, recoverable: false },
    { enabled: false, recoverable: true }, { enabled: true, recoverable: true },
  ])('DSN=$enabled・回復可能=$recoverable でも描画例外をローカルへ報告する', async ({ enabled, recoverable }) => {
    const send = vi.fn(() => Promise.resolve({}));
    const { init } = await vi.importActual<typeof Sentry>('@sentry/react');
    vi.mocked(Sentry.init).mockImplementation((options) => init({
      ...options, transport: (): { readonly send: typeof send; readonly flush: () => Promise<boolean> } => ({
        send, flush: () => Promise.resolve(true),
      }),
    }));
    const local = vi.fn((event: Readonly<ErrorEvent>) => { event.preventDefault(); });
    window.addEventListener('error', local);
    using listener = { [Symbol.dispose]: (): void => { window.removeEventListener('error', local); } };
    using fixture = mountFixture(enabled ? config : { ...config, dsn: '' });
    const mount = await loadMount();
    const render = vi.fn<() => ReactNode>()
      .mockImplementationOnce(() => { throw createSecretError(); })
      .mockReturnValue(<span>復旧</span>);
    const Recovering = (): ReactNode => render();
    mount(recoverable ? <Recovering /> : <Broken />);
    await vi.waitFor(() => { expect(local).toHaveBeenCalled(); });
    if (recoverable) {
      expect(document.body.textContent).toContain('復旧');
      expect(local.mock.calls[0]?.[0].error).toHaveProperty('cause.message', expect.stringContaining(PUBLIC_MESSAGE));
    } else {
      expect(local.mock.calls[0]?.[0].error).toHaveProperty('message', expect.stringContaining(PUBLIC_MESSAGE));
    }
    if (enabled) {
      await Sentry.flush(2000);
      expect(send).toHaveBeenCalledTimes(1);
      const serialized = JSON.stringify(send.mock.calls);
      expect(serialized).toContain(PUBLIC_MESSAGE);
      expect(serialized).not.toContain(SECRET_MARKER);
      expect(serialized).not.toContain('?code=');
    } else {
      expect(Sentry.init).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    }
    listener[Symbol.dispose]();
    fixture[Symbol.dispose]();
    expect(fixture.off).toHaveBeenCalledWith('change', fixture.on.mock.calls[0]?.[1]);
  });

  it('ブラウザの送信も発生元と例外名ごとに抑制し、五分の期限と百件の上限を守る', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(0);
    const send = vi.fn(() => Promise.resolve({}));
    const { init } = await vi.importActual<typeof Sentry>('@sentry/react');
    vi.mocked(Sentry.init).mockImplementation((options) => init({
      ...options,
      transport: (): { readonly send: typeof send; readonly flush: () => Promise<boolean> } => ({
        send, flush: () => Promise.resolve(true),
      }),
    }));
    using fixture = mountFixture(config);
    const mount = await loadMount();
    mount(<span>配信画面</span>);
    const report = (source: string): void => {
      Sentry.captureException(new Error('通信失敗'), { tags: { source } });
    };
    report('projector');
    report('projector');
    report('other');
    await Sentry.flush(2000);
    expect(send).toHaveBeenCalledTimes(2);
    Sentry.captureException(new TypeError('通信失敗'), { tags: { source: 'projector' } });
    await Sentry.flush(2000);
    expect(send).toHaveBeenCalledTimes(3);
    Sentry.captureException(new TypeError('通信失敗'), { tags: { source: 'projector' } });
    await Sentry.flush(2000);
    expect(send).toHaveBeenCalledTimes(3);
    const occurrences = (source: string, type: string): number => send.mock.calls.filter((call) => {
      const serialized = JSON.stringify(call);
      return serialized.includes(`"source":${JSON.stringify(source)}`)
        && serialized.includes(`"type":${JSON.stringify(type)}`);
    }).length;
    const sources = ['projector', ...Array.from({ length: 105 }, (_, index) => `source-${index}`)];
    Array.from({ length: 4 }).forEach(() => { sources.forEach(report); });
    await Sentry.flush(2000);
    expect(send).toHaveBeenCalledTimes(100);
    sources.forEach((source) => {
      expect(occurrences(source, 'Error')).toBeLessThanOrEqual(1);
    });
    expect(occurrences('projector', 'Error')).toBe(1);
    expect(occurrences('projector', 'TypeError')).toBe(1);
    vi.setSystemTime(Date.now() + 5 * 60 * 1000);
    sources.forEach(report);
    await Sentry.flush(2000);
    expect(send).toHaveBeenCalledTimes(200);
    expect(occurrences('projector', 'Error')).toBe(2);
    expect(occurrences('projector', 'TypeError')).toBe(1);
    fixture[Symbol.dispose]();
  });

  it.each([false, true])('捕捉済み描画例外を console へ報告し、遅延 DSN 有効=%s なら送信する', async (enabled) => {
    const send = vi.fn(() => Promise.resolve({}));
    const { init } = await vi.importActual<typeof Sentry>('@sentry/react');
    vi.mocked(Sentry.init).mockImplementation((options) => init({
      ...options, transport: (): { readonly send: typeof send; readonly flush: () => Promise<boolean> } => ({
        send, flush: () => Promise.resolve(true),
      }),
    }));
    const local = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    using fixture = mountFixture(undefined);
    const mount = await loadMount();
    mount(<Boundary><DelayedFailure /></Boundary>);
    await vi.waitFor(() => { expect(document.body.textContent).toContain('初期描画'); });
    expect(Sentry.init).not.toHaveBeenCalled();
    const update = fixture.on.mock.calls[0]?.[1];
    update?.(enabled ? config : { ...config, dsn: '' });
    Sentry.setExtras(secretEventData.extra);
    Sentry.addBreadcrumb({ message: SECRET_MARKER });
    document.querySelector('button')?.click();
    await vi.waitFor(() => { expect(local).toHaveBeenCalledWith(expect.any(Error)); });
    if (!enabled) {
      expect(Sentry.init).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
      return;
    }
    await Sentry.flush(2000);
    const serialized = JSON.stringify(send.mock.calls);
    expect(send).toHaveBeenCalledTimes(1);
    expect(serialized).toContain(PUBLIC_MESSAGE);
    expect(serialized).toContain('接続失敗');
    expect(serialized).not.toContain(SECRET_MARKER);
    expect(serialized).not.toContain('breadcrumbs');
    Sentry.captureEvent({ ...secretEventData, tags: { source: 'message' } });
    Sentry.captureException(new Error(PUBLIC_MESSAGE), { tags: { source: 'public' } });
    await Sentry.flush(2000);
    expect(JSON.stringify(send.mock.calls)).toContain(`"value":"${PUBLIC_MESSAGE}"`);
    expect(JSON.stringify(send.mock.calls)).not.toContain(SECRET_MARKER);
    expect(Sentry.init).toHaveBeenCalledTimes(1);
  });
});
