import { describe, expect, it } from 'vitest';

import type { QrCodesDTO } from '@/application/graphics-display-settings-read-contract';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import { createQrCodesSetHandler } from '@/bundle/extension/qr-codes-handler';
import {
  createAckMock,
  readAckResult
} from '@/bundle/extension/test-helpers';
import { isErr, isOk } from '@/domain/shared/result';
import { NOOP_ERROR_REPORTER } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

// 単純 in-memory Replicant fixture(layout-display-settings-handler.test.ts と同方針)。
const createReplicantSpy = (): ReplicantValueStore<QrCodesDTO> & {
  readonly snapshot: () => QrCodesDTO | undefined;
} => {
  const state: MutableRef<QrCodesDTO | undefined> = { current: undefined };
  return {
    get value(): QrCodesDTO | undefined {
      return state.current;
    },
    set value(next: QrCodesDTO | undefined) {
      // eslint-disable-next-line functional/immutable-data -- テスト fixture の内部 ref 更新
      state.current = next;
    },
    snapshot: () => state.current,
  };
};

describe('createQrCodesSetHandler', () => {
  describe('正常系', () => {
    it('left/right の URL を受けたら Replicant へ書き ack=Result.ok({applied:true}) を返す', async () => {
      const replicant = createReplicantSpy();
      const handler = createQrCodesSetHandler({ errorReporter: NOOP_ERROR_REPORTER, qrCodesReplicant: replicant });
      const { ack, spy } = createAckMock();

      await handler(
        {
          left: 'https://horaro.org/example-event',
          right: 'https://x.com/example_event',
        },
        ack,
      );

      expect(replicant.snapshot()).toEqual({
        left: 'https://horaro.org/example-event',
        right: 'https://x.com/example_event',
      });
      const result = readAckResult(spy);
      expect(isOk(result)).toBe(true);
      if (!isOk(result)) throw new Error('unreachable');
      expect(result.data).toEqual({ applied: true });
    });

    it('left/right 両方空文字でも Replicant へ書く(QR を消す運用)', async () => {
      const replicant = createReplicantSpy();
      const handler = createQrCodesSetHandler({ errorReporter: NOOP_ERROR_REPORTER, qrCodesReplicant: replicant });
      const { ack } = createAckMock();

      await handler({ left: '', right: '' }, ack);

      expect(replicant.snapshot()).toEqual({ left: '', right: '' });
    });

    it('片方だけ空文字の混在でも書く(運用上の柔軟性)', async () => {
      const replicant = createReplicantSpy();
      const handler = createQrCodesSetHandler({ errorReporter: NOOP_ERROR_REPORTER, qrCodesReplicant: replicant });
      const { ack } = createAckMock();

      await handler({ left: '', right: 'https://x.com/example_event' }, ack);

      expect(replicant.snapshot()).toEqual({
        left: '',
        right: 'https://x.com/example_event',
      });
    });
  });

  describe('payload バリデーション', () => {
    it('left or right が欠落していたら VALIDATION で弾き Replicant は書き換えない', async () => {
      const replicant = createReplicantSpy();
      const handler = createQrCodesSetHandler({ errorReporter: NOOP_ERROR_REPORTER, qrCodesReplicant: replicant });
      const { ack, spy } = createAckMock();

      await handler({ left: 'x' }, ack);

      expect(replicant.snapshot()).toBeUndefined();
      const result = readAckResult(spy);
      expect(isErr(result)).toBe(true);
      if (!isErr(result)) throw new Error('unreachable');
      expect(result.error.code).toBe('VALIDATION');
    });

    it('left or right が string 以外なら VALIDATION で弾く', async () => {
      const replicant = createReplicantSpy();
      const handler = createQrCodesSetHandler({ errorReporter: NOOP_ERROR_REPORTER, qrCodesReplicant: replicant });
      const { ack, spy } = createAckMock();

      await handler({ left: 1, right: '' }, ack);

      expect(replicant.snapshot()).toBeUndefined();
      const result = readAckResult(spy);
      expect(isErr(result)).toBe(true);
    });
  });
});
