import { describe, expect, it } from 'vitest';

import type { PerformerAccountDisplayDTO } from '@/application/graphics-display-settings-read-contract';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import { createPerformerAccountSetHandler } from '@/bundle/extension/performer-account-display-handler';
import {
  createAckMock,
  readAckResult
} from '@/bundle/extension/test-helpers';
import { isErr, isOk } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

// 単純 in-memory Replicant fixture(qr-codes-handler.test.ts と同方針)。
const createReplicantSpy = (): ReplicantValueStore<PerformerAccountDisplayDTO> & {
  readonly snapshot: () => PerformerAccountDisplayDTO | undefined;
} => {
  const state: MutableRef<PerformerAccountDisplayDTO | undefined> = {
    current: undefined,
  };
  return {
    get value(): PerformerAccountDisplayDTO | undefined {
      return state.current;
    },
    set value(next: PerformerAccountDisplayDTO | undefined) {
      // eslint-disable-next-line functional/immutable-data -- テスト fixture の内部 ref 更新
      state.current = next;
    },
    snapshot: () => state.current,
  };
};

describe('createPerformerAccountSetHandler', () => {
  describe('正常系', () => {
    it('rotationIntervalSeconds を Replicant へ書き ack=Result.ok({applied:true}) を返す', async () => {
      const replicant = createReplicantSpy();
      const handler = createPerformerAccountSetHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        performerAccountDisplayReplicant: replicant,
      });
      const { ack, spy } = createAckMock();

      await handler({ rotationIntervalSeconds: 15 }, ack);

      expect(replicant.snapshot()).toEqual({ rotationIntervalSeconds: 15 });
      const result = readAckResult(spy);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) throw new Error('unreachable');
      expect(result.data).toEqual({ applied: true });
    });
  });

  describe('payload バリデーション', () => {
    it.each([0, -5, 1.5, '15'])(
      '不正な rotationIntervalSeconds(%s)は VALIDATION で弾き Replicant を書き換えない',
      async (rotationIntervalSeconds) => {
        const replicant = createReplicantSpy();
        const handler = createPerformerAccountSetHandler({
          errorReporter: NOOP_ERROR_REPORTER,
          performerAccountDisplayReplicant: replicant,
        });
        const { ack, spy } = createAckMock();

        await handler({ rotationIntervalSeconds }, ack);

        expect(replicant.snapshot()).toBeUndefined();
        const result = readAckResult(spy);
        expect(isErr(result)).toBe(true);
        if (!isErr(result)) throw new Error('unreachable');
        expect(result.error.code).toBe('VALIDATION');
      },
    );

    it('キー欠落は VALIDATION で弾く', async () => {
      const replicant = createReplicantSpy();
      const handler = createPerformerAccountSetHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        performerAccountDisplayReplicant: replicant,
      });
      const { ack, spy } = createAckMock();

      await handler({}, ack);

      expect(replicant.snapshot()).toBeUndefined();
      const result = readAckResult(spy);
      expect(isErr(result)).toBe(true);
    });
  });

  describe('書込失敗', () => {
    it('Replicant への代入が throw したら ack が EXTERNAL の error になる', async () => {
      const replicant: ReplicantValueStore<PerformerAccountDisplayDTO> = {
        get value(): PerformerAccountDisplayDTO | undefined {
          return undefined;
        },
        set value(_next: PerformerAccountDisplayDTO | undefined) {
          throw new Error('write failed');
        },
      };
      const handler = createPerformerAccountSetHandler({
        errorReporter: NOOP_ERROR_REPORTER,
        performerAccountDisplayReplicant: replicant,
      });
      const { ack, spy } = createAckMock();

      await handler({ rotationIntervalSeconds: 15 }, ack);

      const result = readAckResult(spy);
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) throw new Error('unreachable');
      expect(result.error.code).toBe('EXTERNAL');
    });
  });
});
