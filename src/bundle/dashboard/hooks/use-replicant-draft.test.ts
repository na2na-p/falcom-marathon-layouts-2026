import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

afterEach(() => {
  cleanup();
});

import { useReplicantDraft } from '@/bundle/dashboard/hooks/use-replicant-draft';

describe('useReplicantDraft', () => {
  it('source 未到着 (undefined) のときは fallback で初期化する', () => {
    const { result } = renderHook(() =>
      useReplicantDraft<string | undefined, string>(
        undefined,
        (s) => s ?? 'fallback',
      ),
    );
    expect(result.current[0]).toBe('fallback');
  });

  it('source が後から hydrate されたら draft を作り直す', () => {
    const initialProps: { readonly source: string | undefined } = { source: undefined };
    const { result, rerender } = renderHook(
      ({ source }: { readonly source: string | undefined }) =>
        useReplicantDraft(source, (s) => s ?? 'fallback'),
      { initialProps },
    );
    expect(result.current[0]).toBe('fallback');

    rerender({ source: 'hydrated' });
    expect(result.current[0]).toBe('hydrated');
  });

  it('ローカル編集は同一 source の再 render では保持される', () => {
    const source = { value: 'persisted' };
    const { result, rerender } = renderHook(() =>
      useReplicantDraft(source, (s) => s.value),
    );
    act(() => {
      result.current[1]('editing');
    });
    expect(result.current[0]).toBe('editing');

    rerender();
    expect(result.current[0]).toBe('editing');
  });

  it('source の identity が変わると編集中 draft を上流値で上書きする', () => {
    const { result, rerender } = renderHook(
      ({ source }: { readonly source: { readonly value: string } }) =>
        useReplicantDraft(source, (s) => s.value),
      { initialProps: { source: { value: 'first' } } },
    );
    act(() => {
      result.current[1]('editing');
    });
    expect(result.current[0]).toBe('editing');

    rerender({ source: { value: 'second' } });
    expect(result.current[0]).toBe('second');
  });
});
