
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import type { Mock } from 'vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TimerDisplayDTO } from '@/application/run-observation-contract';
import { createScheduleSenders, useScheduleProjection } from '@/bundle/dashboard/hooks/use-schedule-projection';
import { createNodecgSendMessage } from '@/bundle/dashboard/lib/nodecg-send-message';
import type { PendingChange } from '@/bundle/dashboard/lib/schedule-projection';
import type { ProgressEntryDTO } from '@/domain/progress/progress-entry';
import { appError } from '@/domain/shared/app-error';
import { err, ok } from '@/domain/shared/result';

type ScheduleSenders =
  Parameters<typeof useScheduleProjection>[1];

type NodecgSendInvoker =
  Parameters<typeof createNodecgSendMessage>[0];

afterEach(() => {
  cleanup();
});

const baseEntries: readonly ProgressEntryDTO[] = [
  { gameId: 'g-1', status: 'closing' },
  { gameId: 'g-2', status: 'scheduled' },
];

const finishedTimer: TimerDisplayDTO = {
  gameId: 'g-1',
  elapsedSeconds: 600,
  status: 'finished',
};

const mutationOk = ok({
  affectedGameId: 'g-1',
  recalculated: true,
  mirrored: true,
});

const progressOk = ok({
  committed: true,
  currentGameId: 'g-2',
  hasNext: true,
});

const buildDeferred = <T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} => Promise.withResolvers<T>();

type SenderMocks = {
  readonly reorder: Mock<ScheduleSenders['reorder']>;
  readonly insertBackup: Mock<ScheduleSenders['insertBackup']>;
  readonly skip: Mock<ScheduleSenders['skip']>;
  readonly returnBackup: Mock<ScheduleSenders['returnBackup']>;
  readonly advanceFromClosing: Mock<ScheduleSenders['advanceFromClosing']>;
  readonly goTo: Mock<ScheduleSenders['goTo']>;
  readonly overridePlan: Mock<ScheduleSenders['overridePlan']>;
};

const buildSenders = (): SenderMocks => ({
  reorder: vi.fn<ScheduleSenders['reorder']>(() => Promise.resolve(mutationOk)),
  insertBackup: vi.fn<ScheduleSenders['insertBackup']>(() => Promise.resolve(mutationOk)),
  skip: vi.fn<ScheduleSenders['skip']>(() => Promise.resolve(mutationOk)),
  returnBackup: vi.fn<ScheduleSenders['returnBackup']>(() => Promise.resolve(mutationOk)),
  advanceFromClosing: vi.fn<ScheduleSenders['advanceFromClosing']>(() => Promise.resolve(mutationOk)),
  goTo: vi.fn<ScheduleSenders['goTo']>(() => Promise.resolve(progressOk)),
  overridePlan: vi.fn<ScheduleSenders['overridePlan']>(() => Promise.resolve(mutationOk)),
});

describe('useScheduleProjection', () => {
  it('中止と取消を準備して表示が元に戻っても未送信の変更を配信済みとして扱わない', () => {
    const senders = buildSenders();
    const { result } = renderHook(() => useScheduleProjection(baseEntries, senders));
    act(() => {
      result.current.enqueue({ kind: 'skip', gameId: 'g-2', undo: false });
      result.current.enqueue({ kind: 'skip', gameId: 'g-2', undo: true });
    });
    expect(result.current.projection.entries).toEqual(baseEntries);
    expect(result.current.projection.uncommittedGameIds.has('g-2')).toBe(true);
    expect(result.current.pendingChanges).toHaveLength(2);
  });

  it('同じ配信内容が新しい配列で渡されても編集中の変更を保持する', () => {
    const senders = buildSenders();
    const { result, rerender } = renderHook(() =>
      useScheduleProjection(baseEntries.map((entry) => ({ ...entry })), senders),
    );
    act(() => { result.current.enqueue({ kind: 'skip', gameId: 'g-2', undo: false }); });
    rerender();
    expect(result.current.projection.entries.find((entry) => entry.gameId === 'g-2')?.status).toBe('cancelled');
  });

  it.each(['配信が応答より先', '応答が配信より先'])('%sでも追加済みの予備ゲームを重ねない', async (order) => {
    const first = buildDeferred<typeof mutationOk>();
    const second = buildDeferred<typeof mutationOk>();
    const senders = buildSenders();
    senders.insertBackup.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result, rerender } = renderHook(
      ({ entries }: { readonly entries: readonly ProgressEntryDTO[] }) => useScheduleProjection(entries, senders),
      { initialProps: { entries: baseEntries } },
    );
    act(() => {
      result.current.enqueue({ kind: 'insertBackup', gameId: 'backup-1', position: 2 });
      result.current.enqueue({ kind: 'insertBackup', gameId: 'backup-2', position: 3 });
      result.current.commit();
    });
    const delivered: readonly ProgressEntryDTO[] = [
      ...baseEntries, { gameId: 'backup-1', status: 'scheduled', isBackup: true },
    ];
    if (order === '配信が応答より先') rerender({ entries: delivered });
    await act(async () => { first.resolve(mutationOk); await first.promise; });
    if (order === '応答が配信より先') rerender({ entries: delivered });
    expect(result.current.projection.entries.map((entry) => entry.gameId)).toEqual([
      'g-1', 'g-2', 'backup-1', 'backup-2',
    ]);
    expect(result.current.projection.uncommittedGameIds).toEqual(new Set(['backup-2']));
    expect(result.current.pendingChanges).toHaveLength(1);
    await act(async () => { second.resolve(mutationOk); await second.promise; });
    expect(result.current.pendingChanges).toEqual([]);
    expect(result.current.projection.entries.map((entry) => entry.gameId)).toEqual(['g-1', 'g-2', 'backup-1']);
    rerender({ entries: [...delivered, { gameId: 'backup-2', status: 'scheduled', isBackup: true }] });
    expect(result.current.projection.uncommittedGameIds.size).toBe(0);
    rerender({ entries: [...baseEntries, { gameId: 'backup-2', status: 'scheduled', isBackup: true }] });
    expect(result.current.projection.entries.map((entry) => entry.gameId)).toEqual(['g-1', 'g-2', 'backup-2']);
  });

  it.each(['成功', '途中失敗'])('成功応答ごとに保留とマーカーを減らし、%sなら残りだけを保持する', async (outcome) => {
    const first = buildDeferred<typeof mutationOk>();
    const second = Promise.withResolvers<Awaited<ReturnType<ScheduleSenders['skip']>>>();
    const third = buildDeferred<typeof mutationOk>();
    const senders = buildSenders();
    senders.insertBackup.mockReturnValueOnce(first.promise).mockReturnValueOnce(third.promise);
    senders.skip.mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useScheduleProjection(baseEntries, senders));
    const changes: readonly PendingChange[] = [
      { kind: 'insertBackup', gameId: 'backup-1', position: 2 },
      { kind: 'skip', gameId: 'g-2', undo: false },
      { kind: 'insertBackup', gameId: 'backup-2', position: 3 },
    ];
    act(() => {
      changes.forEach((change) => { result.current.enqueue(change); });
      result.current.commit();
    });
    await act(async () => { first.resolve(mutationOk); await first.promise; });
    expect(result.current.pendingChanges).toEqual(changes.slice(1));
    expect(result.current.projection.uncommittedGameIds).toEqual(new Set(['g-2', 'backup-2']));
    expect(result.current.canCommit).toBe(false);
    expect(result.current.canDiscard).toBe(false);
    await act(async () => {
      second.resolve(outcome === '成功' ? mutationOk : err(appError('EXTERNAL', '送信失敗')));
      await second.promise;
    });
    if (outcome === '成功') {
      expect(result.current.pendingChanges).toEqual(changes.slice(2));
      expect(result.current.projection.uncommittedGameIds).toEqual(new Set(['backup-2']));
      await act(async () => { third.resolve(mutationOk); await third.promise; });
      expect(result.current.pendingChanges).toEqual([]);
      expect(result.current.projection.entries).toEqual(baseEntries);
      expect(result.current.projection.uncommittedGameIds.size).toBe(0);
    } else {
      expect(result.current.pendingChanges).toEqual(changes.slice(1));
      expect(result.current.projection.entries.map((entry) => entry.gameId)).toEqual(['g-1', 'g-2', 'backup-2']);
      expect(result.current.projection.uncommittedGameIds).toEqual(new Set(['g-2', 'backup-2']));
      expect(senders.insertBackup).toHaveBeenCalledTimes(1);
      expect(result.current.canCommit).toBe(true);
      expect(result.current.canDiscard).toBe(true);
      act(() => { result.current.discard(); });
      expect(result.current.projection.entries).toEqual(baseEntries);
    }
    expect(result.current.isApplying).toBe(false);
  });

  it.each([false, true])('成功した並べ替えと挿入を再適用せず、観測した別変更も保持する: %s', async (unrelated) => {
    const reordered = buildDeferred<typeof mutationOk>();
    const inserted = buildDeferred<typeof mutationOk>();
    const last = buildDeferred<typeof mutationOk>();
    const senders = buildSenders();
    senders.reorder.mockReturnValueOnce(reordered.promise);
    senders.insertBackup.mockReturnValueOnce(inserted.promise).mockReturnValueOnce(last.promise);
    const initial = [
      { gameId: 'c', status: 'current' }, { gameId: 'a', status: 'scheduled' },
      { gameId: 'b', status: 'scheduled' },
    ] as const satisfies readonly ProgressEntryDTO[];
    const initialProps: { readonly entries: readonly ProgressEntryDTO[] } = { entries: initial };
    const { result, rerender } = renderHook(
      ({ entries }: { readonly entries: readonly ProgressEntryDTO[] }) => useScheduleProjection(entries, senders),
      { initialProps },
    );
    const changes: readonly PendingChange[] = [
      { kind: 'reorder', orderedIds: ['c', 'b', 'a'] },
      { kind: 'insertBackup', gameId: 'x', position: 2 },
      { kind: 'insertBackup', gameId: 'y', position: 4 },
    ];
    act(() => {
      changes.forEach((change) => { result.current.enqueue(change); });
      result.current.commit();
    });
    rerender({ entries: [initial[0], initial[2], initial[1]] });
    await act(async () => { reordered.resolve(mutationOk); await reordered.promise; });
    expect(result.current.pendingChanges).toEqual(changes.slice(1));
    const observed: readonly ProgressEntryDTO[] = [
      { gameId: 'c', status: unrelated ? 'closing' : 'current' },
      initial[2], { gameId: 'x', status: 'scheduled', isBackup: true }, initial[1],
      ...(unrelated ? [{ gameId: 'z', status: 'scheduled' } as const] : []),
    ];
    rerender({ entries: observed });
    await act(async () => { inserted.resolve(mutationOk); await inserted.promise; });
    expect(result.current.projection.entries.map((value) => value.gameId)).toEqual([
      'c', 'b', 'x', 'a', 'y', ...(unrelated ? ['z'] : []),
    ]);
    expect(result.current.projection.entries[0]?.status).toBe(unrelated ? 'closing' : 'current');
    expect(result.current.pendingChanges).toEqual(changes.slice(2));
    expect(result.current.projection.uncommittedGameIds).toEqual(new Set(['y']));
    expect(senders.reorder).toHaveBeenCalledWith({ orderedGameIds: ['c', 'b', 'a'] });
    expect(senders.insertBackup.mock.calls).toEqual([
      [{ gameId: 'x', position: 2 }], [{ gameId: 'y', position: 4 }],
    ]);
    await act(async () => { last.resolve(mutationOk); await last.promise; });
    expect(result.current.pendingChanges).toEqual([]);
    expect(result.current.projection.entries).toEqual(observed);
  });

  it('重複応答と再試行前の遅延応答で次の変更を完了しない', async () => {
    const invoke = vi.fn<NodecgSendInvoker>();
    const senders = createScheduleSenders(createNodecgSendMessage(invoke));
    const { result } = renderHook(() => useScheduleProjection(baseEntries, senders));
    const changes: readonly PendingChange[] = [
      { kind: 'insertBackup', gameId: 'x', position: 2 },
      { kind: 'insertBackup', gameId: 'y', position: 3 },
      { kind: 'insertBackup', gameId: 'z', position: 4 },
    ];
    act(() => {
      changes.forEach((change) => { result.current.enqueue(change); });
      result.current.commit();
    });
    const first = invoke.mock.calls[0]?.[2];
    if (first === undefined) throw new Error('最初の送信がありません');
    await act(async () => { first(null, mutationOk); await Promise.resolve(); });
    const second = invoke.mock.calls[1]?.[2];
    if (second === undefined) throw new Error('次の送信がありません');
    await act(async () => { first(null, mutationOk); await Promise.resolve(); });
    expect(result.current.pendingChanges).toEqual(changes.slice(1));
    expect(invoke).toHaveBeenCalledTimes(2);
    await act(async () => { second(null, err(appError('EXTERNAL', '送信失敗'))); await Promise.resolve(); });
    act(() => { result.current.commit(); });
    expect(invoke).toHaveBeenCalledTimes(3);
    await act(async () => { second(null, mutationOk); first(null, mutationOk); await Promise.resolve(); });
    expect(result.current.pendingChanges).toEqual(changes.slice(1));
    expect(result.current.isApplying).toBe(true);
    expect(invoke).toHaveBeenCalledTimes(3);
    const retried = invoke.mock.calls[2]?.[2];
    if (retried === undefined) throw new Error('再試行の送信がありません');
    await act(async () => { retried(null, mutationOk); await Promise.resolve(); });
    expect(result.current.pendingChanges).toEqual(changes.slice(2));
    expect(invoke).toHaveBeenCalledTimes(4);
    const last = invoke.mock.calls[3]?.[2];
    if (last === undefined) throw new Error('最後の送信がありません');
    await act(async () => { last(null, mutationOk); await Promise.resolve(); });
    expect(result.current.pendingChanges).toEqual([]);
  });

  it('初期 state は pending なし・projection は base 等価・canEdit=true・canAdvance は closing 行有無に従う', () => {
    const senders = buildSenders();
    const { result } = renderHook(() =>
      useScheduleProjection(baseEntries, senders, finishedTimer),
    );
    expect(result.current.pendingChanges).toEqual([]);
    expect(result.current.projection.entries).toEqual(baseEntries);
    expect(result.current.canEdit).toBe(true);
    expect(result.current.canAdvance).toBe(true);
    expect(result.current.isApplying).toBe(false);
  });

  it('advance 対象になり得る entry が無いとき canAdvance=false', () => {
    const senders = buildSenders();
    const onlyScheduled: readonly ProgressEntryDTO[] = [
      { gameId: 'g-1', status: 'scheduled' },
    ];
    const { result } = renderHook(() =>
      useScheduleProjection(onlyScheduled, senders),
    );
    expect(result.current.canAdvance).toBe(false);
  });

  it('advance の適用中は ack まで advanceInFlight を立て、ack で解放する', async () => {
    const deferred = buildDeferred<typeof mutationOk>();
    const senders = buildSenders();
    senders.advanceFromClosing.mockReturnValue(deferred.promise);
    const { result } = renderHook(() =>
      useScheduleProjection(baseEntries, senders, finishedTimer),
    );
    act(() => {
      result.current.enqueue({ kind: 'advance', gameId: 'g-1' });
      result.current.commit();
    });

    await waitFor(() => {
      expect(senders.advanceFromClosing).toHaveBeenCalledTimes(1);
    });
    expect(result.current.advanceInFlight).toBe(true);

    act(() => {
      deferred.resolve(mutationOk);
    });
    await waitFor(() => {
      expect(result.current.isApplying).toBe(false);
    });
    expect(result.current.advanceInFlight).toBe(false);
  });

  it('discard は pending を全消ししてフラグを初期状態へ戻す', () => {
    const senders = buildSenders();
    const { result } = renderHook(() =>
      useScheduleProjection(baseEntries, senders, finishedTimer),
    );
    act(() => {
      result.current.enqueue({ kind: 'skip', gameId: 'g-2', undo: false });
      result.current.enqueue({ kind: 'reorder', orderedIds: ['g-2', 'g-1'] });
    });
    expect(result.current.pendingChanges.length).toBe(2);
    act(() => {
      result.current.discard();
    });
    expect(result.current.pendingChanges).toEqual([]);
    expect(result.current.canAdvance).toBe(true);
  });

  it('同一 tick で適用を2回呼んでも同じ変更を1回だけ送る', async () => {
    const deferred = buildDeferred<typeof mutationOk>();
    const senders = buildSenders();
    senders.skip.mockReturnValue(deferred.promise);
    const { result } = renderHook(() =>
      useScheduleProjection(baseEntries, senders, finishedTimer),
    );
    act(() => {
      result.current.enqueue({ kind: 'skip', gameId: 'g-2', undo: false });
    });

    act(() => {
      result.current.commit();
      result.current.commit();
    });

    await waitFor(() => {
      expect(senders.skip).toHaveBeenCalledTimes(1);
    });
    act(() => {
      deferred.resolve(mutationOk);
    });
    await waitFor(() => {
      expect(result.current.isApplying).toBe(false);
    });
  });

  it('即時操作を同一 tick で2回要求しても送信は1回', async () => {
    const deferred = buildDeferred<typeof progressOk>();
    const senders = buildSenders();
    senders.goTo.mockReturnValue(deferred.promise);
    const { result } = renderHook(() =>
      useScheduleProjection(baseEntries, senders, finishedTimer),
    );

    act(() => {
      result.current.executeImmediate({
        kind: 'goTo',
        payload: { target: { gameId: 'g-2' }, commit: true },
      });
      result.current.executeImmediate({
        kind: 'goTo',
        payload: { target: { gameId: 'g-2' }, commit: true },
      });
    });

    await waitFor(() => {
      expect(senders.goTo).toHaveBeenCalledTimes(1);
    });
    act(() => {
      deferred.resolve(progressOk);
    });
    await waitFor(() => {
      expect(result.current.immediateOperationInFlight).toBe(false);
    });
  });

  it('同一 tick で適用から即時操作の順に要求すると適用だけを送る', async () => {
    const deferred = buildDeferred<typeof mutationOk>();
    const senders = buildSenders();
    senders.skip.mockReturnValue(deferred.promise);
    const { result } = renderHook(() =>
      useScheduleProjection(baseEntries, senders, finishedTimer),
    );
    act(() => {
      result.current.enqueue({ kind: 'skip', gameId: 'g-2', undo: false });
    });

    act(() => {
      result.current.commit();
      result.current.executeImmediate({
        kind: 'goTo',
        payload: { target: { gameId: 'g-2' }, commit: true },
      });
    });

    await waitFor(() => {
      expect(senders.skip).toHaveBeenCalledTimes(1);
    });
    expect(senders.goTo).not.toHaveBeenCalled();
    act(() => {
      deferred.resolve(mutationOk);
    });
    await waitFor(() => {
      expect(result.current.isApplying).toBe(false);
    });
  });

  it('同一 tick で即時操作から適用の順に要求すると即時操作だけを送る', async () => {
    const deferred = buildDeferred<typeof progressOk>();
    const senders = buildSenders();
    senders.goTo.mockReturnValue(deferred.promise);
    const { result } = renderHook(() =>
      useScheduleProjection(baseEntries, senders, finishedTimer),
    );
    const capturedEnqueue = result.current.enqueue;
    const capturedCommit = result.current.commit;

    act(() => {
      result.current.executeImmediate({
        kind: 'goTo',
        payload: { target: { gameId: 'g-2' }, commit: true },
      });
      capturedEnqueue({ kind: 'skip', gameId: 'g-2', undo: false });
      capturedCommit();
    });

    await waitFor(() => {
      expect(senders.goTo).toHaveBeenCalledTimes(1);
    });
    expect(senders.skip).not.toHaveBeenCalled();
    act(() => {
      deferred.resolve(progressOk);
    });
    await waitFor(() => {
      expect(result.current.immediateOperationInFlight).toBe(false);
    });
  });

  it('捕捉した commit でも再描画後の timer-only revert を読み直して advance を送らない', () => {
    const senders = buildSenders();
    const { result, rerender } = renderHook(
      ({ timerDisplay }: { readonly timerDisplay: TimerDisplayDTO }) =>
        useScheduleProjection(baseEntries, senders, timerDisplay),
      { initialProps: { timerDisplay: finishedTimer } },
    );
    act(() => {
      result.current.enqueue({ kind: 'advance', gameId: 'g-1' });
    });
    const capturedCommit = result.current.commit;
    rerender({
      timerDisplay: { ...finishedTimer, status: 'running' },
    });

    act(() => {
      capturedCommit();
    });

    expect(senders.advanceFromClosing).not.toHaveBeenCalled();
    expect(result.current.pendingChanges).toEqual([
      { kind: 'advance', gameId: 'g-1' },
    ]);
  });

  it('即時操作の遅延応答中は捕捉済み enqueue と commit の入口を止める', async () => {
    const deferred = buildDeferred<typeof progressOk>();
    const senders = buildSenders();
    senders.goTo.mockReturnValue(deferred.promise);
    const { result } = renderHook(() =>
      useScheduleProjection(baseEntries, senders, finishedTimer),
    );
    const capturedEnqueue = result.current.enqueue;
    const capturedCommit = result.current.commit;
    act(() => {
      result.current.executeImmediate({
        kind: 'goTo',
        payload: { target: { gameId: 'g-2' }, commit: true },
      });
    });
    await waitFor(() => {
      expect(senders.goTo).toHaveBeenCalledTimes(1);
    });

    act(() => {
      capturedEnqueue({ kind: 'skip', gameId: 'g-2', undo: false });
      capturedCommit();
    });

    expect(result.current.pendingChanges).toEqual([]);
    expect(senders.skip).not.toHaveBeenCalled();
    act(() => {
      deferred.resolve(progressOk);
    });
    await waitFor(() => {
      expect(result.current.immediateOperationInFlight).toBe(false);
    });
  });

  it('適用の遅延応答中は即時操作の実行判定と追加 enqueue を止める', async () => {
    const deferred = buildDeferred<typeof mutationOk>();
    const senders = buildSenders();
    senders.skip.mockReturnValue(deferred.promise);
    const { result } = renderHook(() =>
      useScheduleProjection(baseEntries, senders, finishedTimer),
    );
    act(() => {
      result.current.enqueue({ kind: 'skip', gameId: 'g-2', undo: false });
    });
    const capturedEnqueue = result.current.enqueue;
    act(() => {
      result.current.commit();
    });
    await waitFor(() => {
      expect(senders.skip).toHaveBeenCalledTimes(1);
    });

    act(() => {
      result.current.executeImmediate({
        kind: 'goTo',
        payload: { target: { gameId: 'g-2' }, commit: true },
      });
      capturedEnqueue({ kind: 'insertBackup', gameId: 'g-99', position: 0 });
    });
    expect(senders.goTo).not.toHaveBeenCalled();
    expect(result.current.pendingChanges).toHaveLength(1);
    act(() => {
      deferred.resolve(mutationOk);
    });
    await waitFor(() => {
      expect(result.current.isApplying).toBe(false);
    });
  });

  it('commit は pending を queue 順に各 sender へ振り分け、すべて成功なら pending を空にする', async () => {
    const senders = buildSenders();
    const { result } = renderHook(() =>
      useScheduleProjection(baseEntries, senders),
    );
    const changes: readonly PendingChange[] = [
      { kind: 'skip', gameId: 'g-2', undo: false },
      { kind: 'reorder', orderedIds: ['g-2', 'g-1'] },
    ];
    act(() => {
      changes.forEach((change) => { result.current.enqueue(change); });
    });
    act(() => {
      result.current.commit();
    });
    await waitFor(() => {
      expect(result.current.isApplying).toBe(false);
    });
    expect(senders.skip).toHaveBeenCalledWith({ gameId: 'g-2' });
    expect(senders.reorder).toHaveBeenCalledWith({ orderedGameIds: ['g-2', 'g-1'] });
    expect(result.current.pendingChanges).toEqual([]);
  });

  it('commit 中の sender 失敗で残りを未送信のまま保持する', async () => {
    const senders = buildSenders();
    senders.skip.mockResolvedValueOnce(err(appError('INTERNAL', '送信失敗')));
    const { result } = renderHook(() =>
      useScheduleProjection(baseEntries, senders),
    );
    act(() => {
      result.current.enqueue({ kind: 'skip', gameId: 'g-2', undo: false });
      result.current.enqueue({ kind: 'reorder', orderedIds: ['g-2', 'g-1'] });
    });
    act(() => {
      result.current.commit();
    });
    await waitFor(() => {
      expect(result.current.isApplying).toBe(false);
    });
    expect(senders.reorder).not.toHaveBeenCalled();
    expect(result.current.pendingChanges.length).toBe(2);
  });

  it('pending が空の commit は何も送らない', () => {
    const senders = buildSenders();
    const { result } = renderHook(() =>
      useScheduleProjection(baseEntries, senders),
    );
    act(() => {
      result.current.commit();
    });
    expect(senders.reorder).not.toHaveBeenCalled();
    expect(senders.insertBackup).not.toHaveBeenCalled();
    expect(senders.skip).not.toHaveBeenCalled();
    expect(senders.advanceFromClosing).not.toHaveBeenCalled();
  });

  it('適用の ack 待ち中は新規編集を積めない', async () => {
    const deferred = buildDeferred<typeof mutationOk>();
    const senders = buildSenders();
    senders.skip.mockReturnValue(deferred.promise);
    const { result } = renderHook(() =>
      useScheduleProjection(baseEntries, senders),
    );
    act(() => {
      result.current.enqueue({ kind: 'skip', gameId: 'g-2', undo: false });
      result.current.commit();
    });
    await waitFor(() => {
      expect(senders.skip).toHaveBeenCalledTimes(1);
    });
    act(() => {
      result.current.enqueue({ kind: 'insertBackup', gameId: 'g-99', position: 0 });
      deferred.resolve(mutationOk);
    });
    await waitFor(() => {
      expect(result.current.isApplying).toBe(false);
    });
    expect(result.current.pendingChanges).toEqual([]);
  });

  it('senders の同一性が ack 待ち中に変わっても同じ変更を再送しない', async () => {
    const deferred = buildDeferred<typeof mutationOk>();
    const firstSenders = buildSenders();
    const nextSenders = buildSenders();
    firstSenders.skip.mockReturnValue(deferred.promise);
    const { result, rerender } = renderHook(
      ({ senders }: { readonly senders: ScheduleSenders }) =>
        useScheduleProjection(baseEntries, senders),
      { initialProps: { senders: firstSenders } },
    );
    act(() => {
      result.current.enqueue({ kind: 'skip', gameId: 'g-2', undo: false });
      result.current.commit();
    });
    await waitFor(() => {
      expect(firstSenders.skip).toHaveBeenCalledTimes(1);
    });

    rerender({ senders: nextSenders });

    expect(firstSenders.skip).toHaveBeenCalledTimes(1);
    expect(nextSenders.skip).not.toHaveBeenCalled();
    act(() => {
      deferred.resolve(mutationOk);
    });
    await waitFor(() => {
      expect(result.current.isApplying).toBe(false);
    });
  });

  it('React StrictMode でも1回の操作につき送信は1回', async () => {
    const senders = buildSenders();
    const { result } = renderHook(
      () => useScheduleProjection(baseEntries, senders),
      { wrapper: StrictMode },
    );
    act(() => {
      result.current.enqueue({ kind: 'skip', gameId: 'g-2', undo: false });
      result.current.commit();
    });
    await waitFor(() => {
      expect(result.current.isApplying).toBe(false);
    });
    expect(senders.skip).toHaveBeenCalledTimes(1);
  });

  it('sender が reject しても適用を解放し、同じ変更を再度適用できる', async () => {
    const senders = buildSenders();
    senders.skip.mockRejectedValueOnce(new Error('network failure'));
    const { result } = renderHook(() =>
      useScheduleProjection(baseEntries, senders),
    );
    act(() => {
      result.current.enqueue({ kind: 'skip', gameId: 'g-2', undo: false });
      result.current.commit();
    });
    await waitFor(() => {
      expect(result.current.isApplying).toBe(false);
    });
    expect(result.current.pendingChanges).toHaveLength(1);

    act(() => {
      result.current.commit();
    });
    await waitFor(() => {
      expect(result.current.pendingChanges).toEqual([]);
    });
    expect(senders.skip).toHaveBeenCalledTimes(2);
  });
});
