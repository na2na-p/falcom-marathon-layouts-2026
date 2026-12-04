import { cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mounts = vi.hoisted(() => ({ mount: vi.fn<(node: ReactElement) => void>() }));
vi.mock('@/bundle/graphics/lib/mount-screen', () => ({ mountScreen: mounts.mount }));
vi.mock('@/bundle/graphics/lib/declare-replicant', () => ({ declareReplicant: (): object => ({}) }));
vi.mock('@/bundle/graphics/hooks/use-replicant', () => ({ useReplicant: (): undefined => undefined }));
vi.mock('@/bundle/graphics/hooks/use-now', () => ({ useNow: (): Date => new Date(0) }));

afterEach(cleanup);

// vitest 5 では clearMocks が既定で有効になり、各テストの前に mount の呼び出し記録が消える。
// entry はモジュール読込時に mount するため、記録を残すには各テストの中で読み込む。
const importEntry = async (search: string, entry: 'single' | 'kuro'): Promise<ReactElement> => {
  window.history.replaceState({}, '', search);
  await (entry === 'single'
    ? import('@/bundle/graphics/entries/single')
    : import('@/bundle/graphics/entries/kuro'));
  return mounts.mount.mock.calls.at(-1)?.[0] ?? <div />;
};

beforeEach(() => {
  vi.resetModules();
});

describe('21:9 entry', () => {
  it('単走の手動指定で専用画面を表示する', async () => {
    render(await importEntry('?aspect=21:9', 'single'));
    expect(screen.getByTestId('kuro-screen')).toBeTruthy();
  });
  it('黎専用は起動時の query が別比率でも 21:9 を表示する', async () => {
    render(await importEntry('?aspect=4:3', 'kuro'));
    expect(screen.getByTestId('kuro-screen')).toBeTruthy();
  });
});
