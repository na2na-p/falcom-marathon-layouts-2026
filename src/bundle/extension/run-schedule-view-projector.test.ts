
import { EventEmitter } from 'node:events';

import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';

import { DisposableStack } from '@/bundle/extension/disposable-stack';
import { createRunScheduleViewProjector } from '@/bundle/extension/run-schedule-view-projector';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantChangeSource } from '@/infrastructure/replicant/replicant-change-source';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

type RunScheduleViewDTO =
  LiveScheduleDTO;

// change 購読の登録シグネチャを明示し、mock.calls から取り出したハンドラを型付きで呼べるようにする
// (unknown 経由の unsafe-call を避ける)。
type ChangeListener = (newValue: LiveScheduleDTO | undefined) => void;
type ChangeRegister = (event: 'change', handler: ChangeListener) => void;

// status のみが凍結判定の関心。gameId は active の同一性判定に使う。
const schedule = (
  entries: readonly {
    readonly gameId: string;
    readonly status: 'scheduled' | 'current' | 'closing' | 'finished' | 'cancelled';
  }[],
): LiveScheduleDTO => ({ entries });

// テスト用 fixture。on は vi.fn() で登録ハンドラを記録し、emitChange は最後に登録された
// ハンドラを mock.calls から取り出して呼ぶことで change 発火を擬似する(内部 ref を持たず
// 破壊的代入を避ける)。runScheduleView は projector が書き込む出力先で、テストは .value を読む。
const buildFixture = (params: {
  readonly liveInitial: LiveScheduleDTO | undefined;
  readonly viewPersisted: RunScheduleViewDTO | undefined;
}): {
  readonly liveScheduleReplicant: ReplicantChangeSource<LiveScheduleDTO>;
  readonly runScheduleViewReplicant: ReplicantValueStore<RunScheduleViewDTO>;
  readonly onSpy: Mock<ChangeRegister>;
  readonly offSpy: Mock<ChangeRegister>;
  readonly emitChange: (next: LiveScheduleDTO | undefined) => void;
} => {
  const onSpy = vi.fn<ChangeRegister>();
  const offSpy = vi.fn<ChangeRegister>();

  const liveScheduleReplicant: ReplicantChangeSource<LiveScheduleDTO> = {
    value: params.liveInitial,
    on: onSpy,
    off: offSpy,
  };
  const runScheduleViewReplicant: ReplicantValueStore<RunScheduleViewDTO> = {
    value: params.viewPersisted,
  };

  // 最後に on('change', handler) で登録されたハンドラを呼んで change 発火を擬似する。
  // mock.calls は ChangeRegister の引数型で型付くため handler は ChangeListener として安全に呼べる。
  const emitChange = (next: LiveScheduleDTO | undefined): void => {
    const handler = onSpy.mock.calls.at(-1)?.[1];
    if (handler !== undefined) handler(next);
  };

  return {
    liveScheduleReplicant,
    runScheduleViewReplicant,
    onSpy,
    offSpy,
    emitChange,
  };
};

describe('createRunScheduleViewProjector', () => {
  describe('start / stop と on/off の疎通', () => {
    it("start() で liveSchedule の on('change', handler) が 1 回登録される", () => {
      const fixture = buildFixture({
        liveInitial: undefined,
        viewPersisted: undefined,
      });
      const projector = createRunScheduleViewProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        runScheduleViewReplicant: fixture.runScheduleViewReplicant,
      });
      projector.start();

      expect(fixture.onSpy).toHaveBeenCalledTimes(1);
      expect(fixture.onSpy).toHaveBeenCalledWith('change', expect.any(Function));
    });

    it('stop() で off(change, 同一ハンドラ) が呼ばれる', () => {
      const fixture = buildFixture({
        liveInitial: undefined,
        viewPersisted: undefined,
      });
      const projector = createRunScheduleViewProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        runScheduleViewReplicant: fixture.runScheduleViewReplicant,
      });
      projector.start();
      projector.stop();

      expect(fixture.offSpy).toHaveBeenCalledTimes(1);
      const registered: unknown = fixture.onSpy.mock.calls[0]?.[1];
      const unregistered: unknown = fixture.offSpy.mock.calls[0]?.[1];
      expect(unregistered).toBe(registered);
    });

    it('二重 stop() の二回目は off を再度呼ばない(no-op 防御)', () => {
      const fixture = buildFixture({
        liveInitial: undefined,
        viewPersisted: undefined,
      });
      const projector = createRunScheduleViewProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        runScheduleViewReplicant: fixture.runScheduleViewReplicant,
      });
      projector.start();
      projector.stop();
      projector.stop();

      expect(fixture.offSpy).toHaveBeenCalledTimes(1);
    });

    it('DisposableStack から解放すると購読が解除される', () => {
      const fixture = buildFixture({
        liveInitial: undefined,
        viewPersisted: undefined,
      });
      const stack = new DisposableStack();
      const projector = createRunScheduleViewProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        runScheduleViewReplicant: fixture.runScheduleViewReplicant,
      });

      stack.use(projector);
      projector.start();
      expect(fixture.offSpy).not.toHaveBeenCalled();

      stack.dispose();
      expect(fixture.offSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('編集相当(active gameId 不変)では発行しない', () => {
    it('並べ替えで entries が変わっても active gameId が同じなら発行しない', () => {
      const fixture = buildFixture({
        liveInitial: schedule([
          { gameId: 'g-1', status: 'scheduled' },
          { gameId: 'g-active', status: 'current' },
          { gameId: 'g-2', status: 'scheduled' },
        ]),
        // 永続ビューは live と同じ active(g-active)を持つ既存凍結値。
        viewPersisted: schedule([
          { gameId: 'g-1', status: 'scheduled' },
          { gameId: 'g-active', status: 'current' },
          { gameId: 'g-2', status: 'scheduled' },
        ]),
      });
      const projector = createRunScheduleViewProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        runScheduleViewReplicant: fixture.runScheduleViewReplicant,
      });
      const frozen = fixture.runScheduleViewReplicant.value;
      projector.start();

      // バックアップ差し込み・並べ替え相当(active=g-active は不変)。
      fixture.emitChange(
        schedule([
          { gameId: 'g-backup', status: 'scheduled' },
          { gameId: 'g-active', status: 'current' },
          { gameId: 'g-1', status: 'scheduled' },
          { gameId: 'g-2', status: 'scheduled' },
        ]),
      );

      // 発行されず、凍結ビューは start 前の値のまま(参照ごと不変)。
      expect(fixture.runScheduleViewReplicant.value).toBe(frozen);
    });
  });

  describe('進行相当(active gameId が変わる)で発行する', () => {
    it('current が g-1 から g-2 へ進んだら liveSchedule の snapshot を発行する', () => {
      const fixture = buildFixture({
        liveInitial: schedule([
          { gameId: 'g-1', status: 'current' },
          { gameId: 'g-2', status: 'scheduled' },
        ]),
        viewPersisted: schedule([
          { gameId: 'g-1', status: 'current' },
          { gameId: 'g-2', status: 'scheduled' },
        ]),
      });
      const projector = createRunScheduleViewProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        runScheduleViewReplicant: fixture.runScheduleViewReplicant,
      });
      projector.start();

      const advanced = schedule([
        { gameId: 'g-1', status: 'finished' },
        { gameId: 'g-2', status: 'current' },
      ]);
      fixture.emitChange(advanced);

      expect(fixture.runScheduleViewReplicant.value).toEqual(advanced);
    });
  });

  describe('起動時の照合(再起動シナリオ)', () => {
    it('永続ビューの active と liveSchedule の active が一致なら発行しない(凍結維持)', () => {
      // 凍結中に編集された live(active は同じ g-active だが entries が違う)と、
      // 進行時点で固まった永続ビューが残る状態で再起動しても、active 同一なら発行しない。
      const persisted = schedule([
        { gameId: 'g-active', status: 'current' },
        { gameId: 'g-old-next', status: 'scheduled' },
      ]);
      const fixture = buildFixture({
        liveInitial: schedule([
          { gameId: 'g-active', status: 'current' },
          { gameId: 'g-edited-next', status: 'scheduled' },
          { gameId: 'g-backup', status: 'scheduled' },
        ]),
        viewPersisted: persisted,
      });
      const projector = createRunScheduleViewProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        runScheduleViewReplicant: fixture.runScheduleViewReplicant,
      });
      projector.start();

      // 無条件初回射影をしないため、編集済み live で凍結ビューが上書きされない。
      expect(fixture.runScheduleViewReplicant.value).toBe(persisted);
    });

    it('永続ビューの active と liveSchedule の active が不一致なら起動時に発行する', () => {
      const fixture = buildFixture({
        liveInitial: schedule([
          { gameId: 'g-2', status: 'current' },
          { gameId: 'g-3', status: 'scheduled' },
        ]),
        // 永続ビューは古い active(g-1)。
        viewPersisted: schedule([{ gameId: 'g-1', status: 'current' }]),
      });
      const projector = createRunScheduleViewProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        runScheduleViewReplicant: fixture.runScheduleViewReplicant,
      });
      projector.start();

      expect(fixture.runScheduleViewReplicant.value).toEqual(
        fixture.liveScheduleReplicant.value,
      );
    });

    it('永続ビュー未初期化(undefined)で liveSchedule に active があれば起動時に発行する', () => {
      const fixture = buildFixture({
        liveInitial: schedule([{ gameId: 'g-1', status: 'current' }]),
        viewPersisted: undefined,
      });
      const projector = createRunScheduleViewProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        runScheduleViewReplicant: fixture.runScheduleViewReplicant,
      });
      projector.start();

      expect(fixture.runScheduleViewReplicant.value).toEqual(
        schedule([{ gameId: 'g-1', status: 'current' }]),
      );
    });

    it('liveSchedule.value が undefined の起動では発行しない(ロード前・防御)', () => {
      const fixture = buildFixture({
        liveInitial: undefined,
        viewPersisted: schedule([{ gameId: 'g-1', status: 'current' }]),
      });
      const persisted = fixture.runScheduleViewReplicant.value;
      const projector = createRunScheduleViewProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        runScheduleViewReplicant: fixture.runScheduleViewReplicant,
      });
      projector.start();

      expect(fixture.runScheduleViewReplicant.value).toBe(persisted);
    });
  });

  describe('active の X→null / null→X 遷移', () => {
    it('active が解除(X→null)されたら発行する', () => {
      const fixture = buildFixture({
        liveInitial: schedule([{ gameId: 'g-1', status: 'current' }]),
        viewPersisted: schedule([{ gameId: 'g-1', status: 'current' }]),
      });
      const projector = createRunScheduleViewProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        runScheduleViewReplicant: fixture.runScheduleViewReplicant,
      });
      projector.start();

      const finished = schedule([{ gameId: 'g-1', status: 'finished' }]);
      fixture.emitChange(finished);

      expect(fixture.runScheduleViewReplicant.value).toEqual(finished);
    });

    it('active が発生(null→X)したら発行する', () => {
      const fixture = buildFixture({
        liveInitial: schedule([{ gameId: 'g-1', status: 'scheduled' }]),
        viewPersisted: schedule([{ gameId: 'g-1', status: 'scheduled' }]),
      });
      const projector = createRunScheduleViewProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        runScheduleViewReplicant: fixture.runScheduleViewReplicant,
      });
      projector.start();

      const started = schedule([{ gameId: 'g-1', status: 'current' }]);
      fixture.emitChange(started);

      expect(fixture.runScheduleViewReplicant.value).toEqual(started);
    });
  });

  describe('深いクローンの独立性', () => {
    it('発行した snapshot は元の liveSchedule 値とオブジェクトグラフを共有しない', () => {
      const source = schedule([
        { gameId: 'g-1', status: 'finished' },
        { gameId: 'g-2', status: 'current' },
      ]);
      const fixture = buildFixture({
        liveInitial: schedule([{ gameId: 'g-1', status: 'current' }]),
        viewPersisted: schedule([{ gameId: 'g-1', status: 'current' }]),
      });
      const projector = createRunScheduleViewProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        runScheduleViewReplicant: fixture.runScheduleViewReplicant,
      });
      projector.start();

      fixture.emitChange(source);
      const published = fixture.runScheduleViewReplicant.value;

      // 値としては一致するが、参照は全階層で別物(深いクローン)。
      // これにより凍結後に元 live を破壊的変更してもビューへ波及しない。
      expect(published).toEqual(source);
      expect(published).not.toBe(source);
      expect(published?.entries).not.toBe(source.entries);
      expect(published?.entries[0]).not.toBe(source.entries[0]);
    });

    it('NodeCG サーバーの Proxy でラップされた値でも発行され、深いクローンが成立する', () => {
      // NodeCG の Replicant は Proxy でラップされるため、structuredClone では複製できない。
      // ネストした runnerResults を含む完全な DTO(narrow な schedule ヘルパでは表せないため直接組む)。
      const source: LiveScheduleDTO = {
        entries: [
          { gameId: 'g-1', status: 'finished' },
          {
            gameId: 'g-2',
            status: 'current',
            runnerResults: [{ performerId: 'p-1', finishTimeSeconds: 42 }],
          },
        ],
      };
      // 素通しの Proxy でラップ(NodeCG のサーバー側 replicant value と同じ構造の擬似)。
      const proxied = new Proxy(source, {});
      const fixture = buildFixture({
        liveInitial: schedule([{ gameId: 'g-1', status: 'current' }]),
        viewPersisted: schedule([{ gameId: 'g-1', status: 'current' }]),
      });
      const projector = createRunScheduleViewProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        runScheduleViewReplicant: fixture.runScheduleViewReplicant,
      });
      projector.start();

      fixture.emitChange(proxied);
      const published = fixture.runScheduleViewReplicant.value;

      expect(published).toEqual(source);
      // 参照は全階層で別物(ネストした runnerResults まで含め独立)。
      expect(published).not.toBe(source);
      expect(published?.entries).not.toBe(source.entries);
      expect(published?.entries[1]).not.toBe(source.entries[1]);
      expect(published?.entries[1]?.runnerResults).not.toBe(
        source.entries[1]?.runnerResults,
      );
    });
  });

  describe('防御(undefined change の無視)', () => {
    it('change で undefined が来ても発行せず凍結ビューを維持する', () => {
      const fixture = buildFixture({
        liveInitial: schedule([{ gameId: 'g-1', status: 'current' }]),
        viewPersisted: schedule([{ gameId: 'g-1', status: 'current' }]),
      });
      const persisted = fixture.runScheduleViewReplicant.value;
      const projector = createRunScheduleViewProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant: fixture.liveScheduleReplicant,
        runScheduleViewReplicant: fixture.runScheduleViewReplicant,
      });
      projector.start();

      fixture.emitChange(undefined);

      expect(fixture.runScheduleViewReplicant.value).toBe(persisted);
    });
  });

  describe('異常系(ログのみ・SSOT 維持)', () => {
    it('Replicant 書込で例外が出ても logger.warn を呼び後続購読を継続する', () => {
      const warn = vi.fn();
      const events = new EventEmitter();
      const liveScheduleReplicant: ReplicantChangeSource<LiveScheduleDTO> = {
        value: schedule([{ gameId: 'g-1', status: 'scheduled' }]),
        on: (event, handler) => { events.on(event, handler); },
        off: (event, handler) => { events.off(event, handler); },
      };
      const write = vi.fn<(next: RunScheduleViewDTO | undefined) => void>()
        .mockImplementationOnce(() => { throw new Error('replicant 書込失敗'); });
      const runScheduleViewReplicant: ReplicantValueStore<RunScheduleViewDTO> = {
        get value(): RunScheduleViewDTO | undefined { return undefined; },
        set value(next: RunScheduleViewDTO | undefined) { write(next); },
      };

      const projector = createRunScheduleViewProjector({
        errorReporter: NOOP_ERROR_REPORTER,
        liveScheduleReplicant,
        runScheduleViewReplicant,
        logger: { warn },
      });
      projector.start();

      events.emit('change', schedule([{ gameId: 'g-1', status: 'current' }]));
      const next = schedule([{ gameId: 'g-2', status: 'current' }]);
      events.emit('change', next);
      expect(write).toHaveBeenCalledTimes(2);
      expect(write).toHaveBeenLastCalledWith(next);
      projector.stop();

      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toContain('run-schedule-view-projector');
    });
  });
});
