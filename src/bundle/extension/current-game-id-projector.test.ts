import { describe, expect, it, vi } from 'vitest';

import type { CurrentGameIdDTO } from '@/application/run-observation-contract';
import { createCurrentGameIdProjector } from '@/bundle/extension/current-game-id-projector';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantChangeSource } from '@/infrastructure/replicant/replicant-change-source';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

// テストごとに同型の fixture を組み立てるヘルパ。on/off は同一インスタンス参照で
// 購読・解除が成立することを検証するため vi.fn() で実体を保持し、最後に呼ばれたハンドラを
// 再呼び出しすることで「change イベント発火」を擬似する(NodeCG の TypedEmitter 互換)。
const buildFixture = (params: {
  readonly initialValue: LiveScheduleDTO | undefined;
}): {
  readonly liveScheduleReplicant: ReplicantChangeSource<LiveScheduleDTO>;
  readonly currentGameIdReplicant: ReplicantValueStore<CurrentGameIdDTO>;
  readonly onSpy: ReturnType<typeof vi.fn>;
  readonly offSpy: ReturnType<typeof vi.fn>;
  // 登録済みの change ハンドラを呼び出して emit を擬似する。
  readonly emitChange: (next: LiveScheduleDTO | undefined) => void;
} => {
  // 最新の change ハンドラ参照(複数 start/stop で差し替わる)。
  const handlerRef: MutableRef<
    ((newValue: LiveScheduleDTO | undefined) => void) | undefined
  > = { current: undefined };

  const onSpy = vi.fn(
    (event: string, handler: (newValue: LiveScheduleDTO | undefined) => void) => {
      if (event === 'change') {
        // eslint-disable-next-line functional/immutable-data -- テストでの内部 ref 更新(本番側は ref 経由で保持・同方針)
        handlerRef.current = handler;
      }
    },
  );

  const offSpy = vi.fn(
    (event: string, handler: (newValue: LiveScheduleDTO | undefined) => void) => {
      if (
        event === 'change' &&
        handlerRef.current !== undefined &&
        handlerRef.current === handler
      ) {
        // eslint-disable-next-line functional/immutable-data -- テストでの内部 ref 更新
        handlerRef.current = undefined;
      }
    },
  );

  const liveScheduleReplicant: ReplicantChangeSource<LiveScheduleDTO> = {
    value: params.initialValue,
    on: onSpy,
    off: offSpy,
  };

  const currentGameIdReplicant: ReplicantValueStore<CurrentGameIdDTO> = {
    value: undefined,
  };

  const emitChange = (next: LiveScheduleDTO | undefined): void => {
    if (handlerRef.current !== undefined) {
      handlerRef.current(next);
    }
  };

  return {
    liveScheduleReplicant,
    currentGameIdReplicant,
    onSpy,
    offSpy,
    emitChange,
  };
};

// よく使う LiveScheduleDTO のビルダ。status のみが本射影の関心。
const liveSchedule = (
  entries: readonly {
    readonly gameId: string;
    readonly status: 'scheduled' | 'current' | 'closing' | 'finished' | 'cancelled';
  }[],
): LiveScheduleDTO => ({ entries });

describe('createCurrentGameIdProjector', () => {
  describe('start / stop と on/off の疎通', () => {
    it("start() で liveSchedule の on('change', handler) が 1 回登録される", () => {
      const fixture = buildFixture({ initialValue: undefined });
      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        currentGameIdReplicant: fixture.currentGameIdReplicant,
      });
      projector.start();

      expect(fixture.onSpy).toHaveBeenCalledTimes(1);
      expect(fixture.onSpy).toHaveBeenCalledWith('change', expect.any(Function));
    });

    it('stop() で off(change, 同一ハンドラ) が呼ばれる', () => {
      const fixture = buildFixture({ initialValue: undefined });
      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        currentGameIdReplicant: fixture.currentGameIdReplicant,
      });
      projector.start();
      projector.stop();

      expect(fixture.offSpy).toHaveBeenCalledTimes(1);
      // on で登録したハンドラと同一参照が off に渡ること。
      // mock.calls の戻りは any[][] のため unknown 経由で持ち上げて narrow を回避する。
      const registered: unknown = fixture.onSpy.mock.calls[0]?.[1];
      const unregistered: unknown = fixture.offSpy.mock.calls[0]?.[1];
      expect(unregistered).toBe(registered);
    });

    it('二重 stop() の二回目は off を再度呼ばない(no-op 防御)', () => {
      const fixture = buildFixture({ initialValue: undefined });
      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        currentGameIdReplicant: fixture.currentGameIdReplicant,
      });
      projector.start();
      projector.stop();
      projector.stop();

      expect(fixture.offSpy).toHaveBeenCalledTimes(1);
    });

    it('多重 start() は前ハンドラを off してから再登録する', () => {
      const fixture = buildFixture({ initialValue: undefined });
      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        currentGameIdReplicant: fixture.currentGameIdReplicant,
      });
      projector.start();
      projector.start();

      expect(fixture.onSpy).toHaveBeenCalledTimes(2);
      expect(fixture.offSpy).toHaveBeenCalledTimes(1);
      // off は最初の on で登録されたハンドラに対して呼ばれる(mock.calls は any[][] のため unknown 経由)。
      const firstHandler: unknown = fixture.onSpy.mock.calls[0]?.[1];
      const firstOffArg: unknown = fixture.offSpy.mock.calls[0]?.[1];
      expect(firstOffArg).toBe(firstHandler);
    });

    it('stop() 後の change emit は射影が走らない(購読解除)', () => {
      const fixture = buildFixture({
        initialValue: liveSchedule([{ gameId: 'g-1', status: 'current' }]),
      });
      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        currentGameIdReplicant: fixture.currentGameIdReplicant,
      });
      projector.start();
      // 初回射影で書き込まれた値。
      expect(fixture.currentGameIdReplicant.value).toEqual({ gameId: 'g-1' });

      projector.stop();
      // stop 後の emit は購読解除済のためハンドラに届かない(本テストの fixture は
      // off で内部 ref を消すため emitChange は no-op になる)。
      fixture.emitChange(liveSchedule([{ gameId: 'g-2', status: 'current' }]));
      expect(fixture.currentGameIdReplicant.value).toEqual({ gameId: 'g-1' });
    });
  });

  describe('Symbol.dispose による自動 stop (Replicant 購読の解除漏れ防止)', () => {
    it('using スコープを抜けると Symbol.dispose=stop が呼ばれ off が走る', () => {
      // using ブロックで自動 dispose を観察する(TypeScript 5.2+ explicit resource management)。
      // ブロック退出時に Symbol.dispose が呼ばれ、stop と同等の off が走り Replicant.on のリークを防ぐ。
      const fixture = buildFixture({ initialValue: undefined });
      {
        using projector = createCurrentGameIdProjector({
          errorReporter: NOOP_ERROR_REPORTER,
          liveScheduleReplicant: fixture.liveScheduleReplicant,
          currentGameIdReplicant: fixture.currentGameIdReplicant,
        });
        projector.start();
        expect(fixture.onSpy).toHaveBeenCalledTimes(1);
        expect(fixture.offSpy).not.toHaveBeenCalled();
      }
      expect(fixture.offSpy).toHaveBeenCalledTimes(1);
      // on で登録したハンドラと同一参照が off に渡ること(mock.calls は any[][] のため unknown 経由)。
      const registered: unknown = fixture.onSpy.mock.calls[0]?.[1];
      const unregistered: unknown = fixture.offSpy.mock.calls[0]?.[1];
      expect(unregistered).toBe(registered);
    });

    it('Symbol.dispose の複数回呼び出しでも stop は一度だけ実行する', () => {
      const fixture = buildFixture({ initialValue: undefined });
      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        currentGameIdReplicant: fixture.currentGameIdReplicant,
      });

      projector.start();
      projector[Symbol.dispose]();
      projector[Symbol.dispose]();
      projector.stop();
      expect(fixture.offSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('初回射影(start 同期)', () => {
    it('liveSchedule.value=undefined の場合は currentGameId を {gameId:null} で初期化する', () => {
      const fixture = buildFixture({ initialValue: undefined });
      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        currentGameIdReplicant: fixture.currentGameIdReplicant,
      });
      projector.start();

      expect(fixture.currentGameIdReplicant.value).toEqual({ gameId: null });
    });

    it('entries が空配列の場合は {gameId:null} を書き出す', () => {
      const fixture = buildFixture({ initialValue: liveSchedule([]) });
      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        currentGameIdReplicant: fixture.currentGameIdReplicant,
      });
      projector.start();

      expect(fixture.currentGameIdReplicant.value).toEqual({ gameId: null });
    });

    it('status=current のエントリが含まれる場合はその gameId を書き出す', () => {
      const fixture = buildFixture({
        initialValue: liveSchedule([
          { gameId: 'g-1', status: 'finished' },
          { gameId: 'g-2', status: 'current' },
          { gameId: 'g-3', status: 'scheduled' },
        ]),
      });
      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        currentGameIdReplicant: fixture.currentGameIdReplicant,
      });
      projector.start();

      expect(fixture.currentGameIdReplicant.value).toEqual({ gameId: 'g-2' });
    });

    it('current が無く scheduled/finished/cancelled のみの場合は {gameId:null} を書き出す', () => {
      const fixture = buildFixture({
        initialValue: liveSchedule([
          { gameId: 'g-1', status: 'finished' },
          { gameId: 'g-2', status: 'scheduled' },
          { gameId: 'g-3', status: 'cancelled' },
        ]),
      });
      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        currentGameIdReplicant: fixture.currentGameIdReplicant,
      });
      projector.start();

      expect(fixture.currentGameIdReplicant.value).toEqual({ gameId: null });
    });

    it('current が無く closing(走者完走後の枠継続)のみの場合は closing の gameId を書き出す', () => {
      // 走者完走で current→closing 遷移直後・dashboard/graphics 双方で「今のゲーム」を見失わない
      // ための契約。closing は配信枠を引き続き占有するため currentGameId は維持される。
      const fixture = buildFixture({
        initialValue: liveSchedule([
          { gameId: 'g-prev', status: 'finished' },
          { gameId: 'g-active', status: 'closing' },
          { gameId: 'g-next', status: 'scheduled' },
        ]),
      });
      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        currentGameIdReplicant: fixture.currentGameIdReplicant,
      });
      projector.start();

      expect(fixture.currentGameIdReplicant.value).toEqual({
        gameId: 'g-active',
      });
    });
  });

  describe('change 発火による再射影', () => {
    it('current が g-1 から g-2 へ前進したら currentGameId が追従する', () => {
      const fixture = buildFixture({
        initialValue: liveSchedule([
          { gameId: 'g-1', status: 'current' },
          { gameId: 'g-2', status: 'scheduled' },
        ]),
      });
      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        currentGameIdReplicant: fixture.currentGameIdReplicant,
      });
      projector.start();
      expect(fixture.currentGameIdReplicant.value).toEqual({ gameId: 'g-1' });

      fixture.emitChange(
        liveSchedule([
          { gameId: 'g-1', status: 'finished' },
          { gameId: 'g-2', status: 'current' },
        ]),
      );
      expect(fixture.currentGameIdReplicant.value).toEqual({ gameId: 'g-2' });
    });

    it('current が解除されたら currentGameId が null に倒れる', () => {
      const fixture = buildFixture({
        initialValue: liveSchedule([{ gameId: 'g-1', status: 'current' }]),
      });
      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        currentGameIdReplicant: fixture.currentGameIdReplicant,
      });
      projector.start();
      expect(fixture.currentGameIdReplicant.value).toEqual({ gameId: 'g-1' });

      fixture.emitChange(liveSchedule([{ gameId: 'g-1', status: 'finished' }]));
      expect(fixture.currentGameIdReplicant.value).toEqual({ gameId: null });
    });

    it('current→closing(走者完走) 遷移後も currentGameId は当該 gameId を維持する', () => {
      // 走者完走で current entry が closing に遷移する経路。配信枠は引き続き同じ game が占有するため、
      // currentGameId は null に倒さず closing の gameId をそのまま流す(dashboard 表示が「(対象ゲーム
      // 未設定) --:-- 停止」に化けて完走タイムが消えるバグの再発を防ぐ)。
      const fixture = buildFixture({
        initialValue: liveSchedule([
          { gameId: 'g-1', status: 'current' },
          { gameId: 'g-2', status: 'scheduled' },
        ]),
      });
      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        currentGameIdReplicant: fixture.currentGameIdReplicant,
      });
      projector.start();
      expect(fixture.currentGameIdReplicant.value).toEqual({ gameId: 'g-1' });

      fixture.emitChange(
        liveSchedule([
          { gameId: 'g-1', status: 'closing' },
          { gameId: 'g-2', status: 'scheduled' },
        ]),
      );
      expect(fixture.currentGameIdReplicant.value).toEqual({ gameId: 'g-1' });
    });

    it('closing→finished 昇格 + 次 scheduled→current 切替で currentGameId が次の gameId に追従する', () => {
      // schedule:advanceFromClosing の経路。closing が finished に昇格し、同時に次の scheduled が
      // current に昇格する。currentGameId は新 current の gameId にスムーズに切り替わる。
      const fixture = buildFixture({
        initialValue: liveSchedule([
          { gameId: 'g-1', status: 'closing' },
          { gameId: 'g-2', status: 'scheduled' },
        ]),
      });
      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        currentGameIdReplicant: fixture.currentGameIdReplicant,
      });
      projector.start();
      expect(fixture.currentGameIdReplicant.value).toEqual({ gameId: 'g-1' });

      fixture.emitChange(
        liveSchedule([
          { gameId: 'g-1', status: 'finished' },
          { gameId: 'g-2', status: 'current' },
        ]),
      );
      expect(fixture.currentGameIdReplicant.value).toEqual({ gameId: 'g-2' });
    });

    it('change で undefined が来た場合も {gameId:null} に倒す(防御)', () => {
      const fixture = buildFixture({
        initialValue: liveSchedule([{ gameId: 'g-1', status: 'current' }]),
      });
      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        currentGameIdReplicant: fixture.currentGameIdReplicant,
      });
      projector.start();

      fixture.emitChange(undefined);
      expect(fixture.currentGameIdReplicant.value).toEqual({ gameId: null });
    });

    it('並べ替え(順序入替)で current の gameId が変わらないなら currentGameId も維持される', () => {
      const fixture = buildFixture({
        initialValue: liveSchedule([
          { gameId: 'g-1', status: 'scheduled' },
          { gameId: 'g-2', status: 'current' },
          { gameId: 'g-3', status: 'scheduled' },
        ]),
      });
      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        currentGameIdReplicant: fixture.currentGameIdReplicant,
      });
      projector.start();
      expect(fixture.currentGameIdReplicant.value).toEqual({ gameId: 'g-2' });

      // 並べ替え(g-3 → g-1 → g-2)。current=g-2 は不変。
      fixture.emitChange(
        liveSchedule([
          { gameId: 'g-3', status: 'scheduled' },
          { gameId: 'g-1', status: 'scheduled' },
          { gameId: 'g-2', status: 'current' },
        ]),
      );
      expect(fixture.currentGameIdReplicant.value).toEqual({ gameId: 'g-2' });
    });
  });

  describe('異常系(ログのみ・SSOT 維持)', () => {
    it('Replicant 書込で例外が出ても logger.warn を呼び後続購読を継続する', () => {
      const warn = vi.fn();
      const handlerRef: MutableRef<
        ((newValue: LiveScheduleDTO | undefined) => void) | undefined
      > = { current: undefined };

      const onSpy = vi.fn(
        (
          event: string,
          handler: (newValue: LiveScheduleDTO | undefined) => void,
        ) => {
          if (event === 'change') {
            // eslint-disable-next-line functional/immutable-data -- テストでの内部 ref 更新
            handlerRef.current = handler;
          }
        },
      );
      const offSpy = vi.fn();

      const liveScheduleReplicant: ReplicantChangeSource<LiveScheduleDTO> = {
        value: liveSchedule([{ gameId: 'g-1', status: 'current' }]),
        on: onSpy,
        off: offSpy,
      };

      // setter で常に例外を投げる Replicant を模す(NodeCG validation 失敗等の擬似)。
      const currentGameIdReplicant: ReplicantValueStore<CurrentGameIdDTO> = {
        get value(): CurrentGameIdDTO | undefined {
          return undefined;
        },
        set value(_next: CurrentGameIdDTO | undefined) {
          throw new Error('replicant 書込失敗');
        },
      };

      const projector = createCurrentGameIdProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant,
        currentGameIdReplicant,
        logger: { warn },
      });
      projector.start();

      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toContain('current-game-id-projector');

      // 後続 emit が来ても購読は外れていない(stop は呼んでいない)。
      if (handlerRef.current !== undefined) {
        handlerRef.current(
          liveSchedule([{ gameId: 'g-2', status: 'current' }]),
        );
      }
      expect(warn).toHaveBeenCalledTimes(2);
    });
  });
});

describe('射影の例外通知', () => {
  it('射影例外を一度通知し、通知が投げても起動と解放を続ける', () => {
    const cause = new Error('write failed');
    const report = vi.fn(() => { throw new Error('report failed'); });
    const fixture = buildFixture({ initialValue: undefined });
    using projector = createCurrentGameIdProjector({
      ...fixture,
      currentGameIdReplicant: {
        get value() { return undefined; },
        set value(_value: CurrentGameIdDTO | undefined) { throw cause; },
      },
      errorReporter: { report },
    });
    expect(() => { projector.start(); }).not.toThrow();
    expect(report).toHaveBeenCalledExactlyOnceWith(cause, 'current-game-id-projector');
  });
});
