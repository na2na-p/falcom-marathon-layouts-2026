import { describe, expect, it } from 'vitest';

import type { LayoutDisplaySettingsDTO } from '@/application/graphics-display-settings-read-contract';
import { createLayoutDisplaySetHandler } from '@/bundle/extension/layout-display-settings-handler';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import {
  createAckMock,
  readAckResult
} from '@/bundle/extension/test-helpers';
import { isErr, isOk } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

// 単純 in-memory Replicant fixture(setter 経由で書込確定を検証する)。
const createReplicantSpy = (): ReplicantValueStore<LayoutDisplaySettingsDTO> & {
  readonly snapshot: () => LayoutDisplaySettingsDTO | undefined;
} => {
  const state: MutableRef<LayoutDisplaySettingsDTO | undefined> = {
    current: undefined,
  };
  return {
    get value(): LayoutDisplaySettingsDTO | undefined {
      return state.current;
    },
    set value(next: LayoutDisplaySettingsDTO | undefined) {
      // eslint-disable-next-line functional/immutable-data -- テスト fixture の内部 ref 更新
      state.current = next;
    },
    snapshot: () => state.current,
  };
};

describe('createLayoutDisplaySetHandler', () => {
  describe('正常系', () => {
    it('showDate:true を受けたら Replicant へ {showDate:true} を書き ack=Result.ok({applied:true}) を返す', async () => {
      const replicant = createReplicantSpy();
      const handler = createLayoutDisplaySetHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        layoutDisplaySettingsReplicant: replicant,
      });
      const { ack, spy } = createAckMock();

      await handler({ showDate: true }, ack);

      expect(replicant.snapshot()).toEqual({ showDate: true });
      const result = readAckResult(spy);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) throw new Error('unreachable');
      expect(result.data).toEqual({ applied: true });
    });

    it('showDate:false を受けたら Replicant へ {showDate:false} を書く', async () => {
      const replicant = createReplicantSpy();
      const handler = createLayoutDisplaySetHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        layoutDisplaySettingsReplicant: replicant,
      });
      const { ack } = createAckMock();

      await handler({ showDate: false }, ack);

      expect(replicant.snapshot()).toEqual({ showDate: false });
    });

    it('複数回呼び出すと最後の値で上書きされる(全置換書込)', async () => {
      const replicant = createReplicantSpy();
      const handler = createLayoutDisplaySetHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        layoutDisplaySettingsReplicant: replicant,
      });
      const { ack } = createAckMock();

      await handler({ showDate: true }, ack);
      await handler({ showDate: false }, ack);

      expect(replicant.snapshot()).toEqual({ showDate: false });
    });
  });

  describe('payload バリデーション', () => {
    it('showDate が boolean でない(string)なら VALIDATION で弾き Replicant は書き換えない', async () => {
      const replicant = createReplicantSpy();
      const handler = createLayoutDisplaySetHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        layoutDisplaySettingsReplicant: replicant,
      });
      const { ack, spy } = createAckMock();

      await handler({ showDate: 'on' }, ack);

      expect(replicant.snapshot()).toBeUndefined();
      const result = readAckResult(spy);
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) throw new Error('unreachable');
      expect(result.error.code).toBe('VALIDATION');
    });

    it('showDate キーが欠落していても VALIDATION で弾く', async () => {
      const replicant = createReplicantSpy();
      const handler = createLayoutDisplaySetHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        layoutDisplaySettingsReplicant: replicant,
      });
      const { ack, spy } = createAckMock();

      await handler({}, ack);

      expect(replicant.snapshot()).toBeUndefined();
      const result = readAckResult(spy);
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) throw new Error('unreachable');
      expect(result.error.code).toBe('VALIDATION');
    });

    it('payload が null でも VALIDATION で弾く(型の侵入を防ぐ)', async () => {
      const replicant = createReplicantSpy();
      const handler = createLayoutDisplaySetHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        layoutDisplaySettingsReplicant: replicant,
      });
      const { ack, spy } = createAckMock();

      await handler(null, ack);

      const result = readAckResult(spy);
      expect(isErr(result)).toBe(true);
    });
  });

  describe('書込失敗系', () => {
    it('Replicant 書込で例外が出たら EXTERNAL を返す', async () => {
      const failingReplicant: ReplicantValueStore<LayoutDisplaySettingsDTO> = {
        get value(): LayoutDisplaySettingsDTO | undefined {
          return undefined;
        },
        set value(_next: LayoutDisplaySettingsDTO | undefined) {
          throw new Error('replicant 書込失敗');
        },
      };
      const handler = createLayoutDisplaySetHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        layoutDisplaySettingsReplicant: failingReplicant,
      });
      const { ack, spy } = createAckMock();

      await handler({ showDate: true }, ack);

      const result = readAckResult(spy);
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) throw new Error('unreachable');
      expect(result.error.code).toBe('EXTERNAL');
    });
  });

  describe('ack 未指定', () => {
    it('ack が undefined でも例外を投げず Replicant の書込は行う', async () => {
      const replicant = createReplicantSpy();
      const handler = createLayoutDisplaySetHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        layoutDisplaySettingsReplicant: replicant,
      });

      await expect(handler({ showDate: true }, undefined)).resolves.toBeUndefined();
      expect(replicant.snapshot()).toEqual({ showDate: true });
    });
  });
});
