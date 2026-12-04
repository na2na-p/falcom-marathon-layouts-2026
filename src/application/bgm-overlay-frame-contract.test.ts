import { describe, expectTypeOf, it } from 'vitest';

import type { BgmApplied } from '@/application/bgm-control-contract';
import { bgmSetBarFrameOnlyMessage } from '@/application/bgm-overlay-frame-contract';
import type { MessageTransport } from '@/application/message-operation';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

const transport: MessageTransport = () => { throw new Error('型検証で送信は実行しない'); };

describe('BGM の枠表示の送信契約', () => {
  it('bgmSetBarFrameOnlyMessage の要求と応答を契約に固定する', () => {
    expectTypeOf(bgmSetBarFrameOnlyMessage.send).toBeCallableWith(transport, { enabled: true });
    expectTypeOf(bgmSetBarFrameOnlyMessage.send).returns.toEqualTypeOf<
      Promise<Result<BgmApplied, AppError>>
    >();
    expectTypeOf<{ invalid: true }>().not.toExtend<Parameters<typeof bgmSetBarFrameOnlyMessage.send>[1]>();
    expectTypeOf(bgmSetBarFrameOnlyMessage.send).returns.not.toEqualTypeOf<Promise<Result<string, AppError>>>();
  });
});
