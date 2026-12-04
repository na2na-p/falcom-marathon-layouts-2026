import { describe, expectTypeOf, it } from 'vitest';

import type { BgmApplied } from '@/application/bgm-control-contract';
import {
  bgmPlayMessage,
  bgmStopMessage,
  bgmNextMessage,
  bgmPrevMessage,
  bgmPlayTrackMessage,
  bgmSetVolumeMessage,
  bgmSetRepeatMessage,
  bgmSetShuffleMessage,
  bgmSetTrackReasonMessage,
} from '@/application/bgm-control-contract';
import type { MessageTransport } from '@/application/message-operation';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

const transport: MessageTransport = () => { throw new Error('型検証で送信は実行しない'); };

describe('BGM の送信契約', () => {
  it('bgmPlayMessage の要求と応答を契約に固定する', () => {
    expectTypeOf(bgmPlayMessage.send).toBeCallableWith(transport, undefined);
    expectTypeOf(bgmPlayMessage.send).returns.toEqualTypeOf<
      Promise<Result<BgmApplied, AppError>>
    >();
    // @ts-expect-error 契約外の入力は送信できない。
    expectTypeOf(bgmPlayMessage.send).toBeCallableWith(transport, { invalid: true });
    // @ts-expect-error 呼出側で応答型を変更できない。
    expectTypeOf(bgmPlayMessage.send).returns.toEqualTypeOf<Promise<Result<string, AppError>>>();
  });

  it('bgmStopMessage の要求と応答を契約に固定する', () => {
    expectTypeOf(bgmStopMessage.send).toBeCallableWith(transport, undefined);
    expectTypeOf(bgmStopMessage.send).returns.toEqualTypeOf<
      Promise<Result<BgmApplied, AppError>>
    >();
    // @ts-expect-error 契約外の入力は送信できない。
    expectTypeOf(bgmStopMessage.send).toBeCallableWith(transport, { invalid: true });
    // @ts-expect-error 呼出側で応答型を変更できない。
    expectTypeOf(bgmStopMessage.send).returns.toEqualTypeOf<Promise<Result<string, AppError>>>();
  });

  it('bgmNextMessage の要求と応答を契約に固定する', () => {
    expectTypeOf(bgmNextMessage.send).toBeCallableWith(transport, undefined);
    expectTypeOf(bgmNextMessage.send).returns.toEqualTypeOf<
      Promise<Result<BgmApplied, AppError>>
    >();
    // @ts-expect-error 契約外の入力は送信できない。
    expectTypeOf(bgmNextMessage.send).toBeCallableWith(transport, { invalid: true });
    // @ts-expect-error 呼出側で応答型を変更できない。
    expectTypeOf(bgmNextMessage.send).returns.toEqualTypeOf<Promise<Result<string, AppError>>>();
  });

  it('bgmPrevMessage の要求と応答を契約に固定する', () => {
    expectTypeOf(bgmPrevMessage.send).toBeCallableWith(transport, undefined);
    expectTypeOf(bgmPrevMessage.send).returns.toEqualTypeOf<
      Promise<Result<BgmApplied, AppError>>
    >();
    // @ts-expect-error 契約外の入力は送信できない。
    expectTypeOf(bgmPrevMessage.send).toBeCallableWith(transport, { invalid: true });
    // @ts-expect-error 呼出側で応答型を変更できない。
    expectTypeOf(bgmPrevMessage.send).returns.toEqualTypeOf<Promise<Result<string, AppError>>>();
  });

  it('bgmPlayTrackMessage の要求と応答を契約に固定する', () => {
    expectTypeOf(bgmPlayTrackMessage.send).toBeCallableWith(transport, { trackUri: 'spotify:track:sample' });
    expectTypeOf(bgmPlayTrackMessage.send).returns.toEqualTypeOf<
      Promise<Result<BgmApplied, AppError>>
    >();
    // @ts-expect-error 契約外の入力は送信できない。
    expectTypeOf(bgmPlayTrackMessage.send).toBeCallableWith(transport, { invalid: true });
    // @ts-expect-error 呼出側で応答型を変更できない。
    expectTypeOf(bgmPlayTrackMessage.send).returns.toEqualTypeOf<Promise<Result<string, AppError>>>();
  });

  it('bgmSetVolumeMessage の要求と応答を契約に固定する', () => {
    expectTypeOf(bgmSetVolumeMessage.send).toBeCallableWith(transport, { volumePercent: 50 });
    expectTypeOf(bgmSetVolumeMessage.send).returns.toEqualTypeOf<
      Promise<Result<BgmApplied, AppError>>
    >();
    // @ts-expect-error 契約外の入力は送信できない。
    expectTypeOf(bgmSetVolumeMessage.send).toBeCallableWith(transport, { invalid: true });
    // @ts-expect-error 呼出側で応答型を変更できない。
    expectTypeOf(bgmSetVolumeMessage.send).returns.toEqualTypeOf<Promise<Result<string, AppError>>>();
  });

  it('bgmSetRepeatMessage の要求と応答を契約に固定する', () => {
    expectTypeOf(bgmSetRepeatMessage.send).toBeCallableWith(transport, { enabled: true });
    expectTypeOf(bgmSetRepeatMessage.send).returns.toEqualTypeOf<
      Promise<Result<BgmApplied, AppError>>
    >();
    // @ts-expect-error 契約外の入力は送信できない。
    expectTypeOf(bgmSetRepeatMessage.send).toBeCallableWith(transport, { invalid: true });
    // @ts-expect-error 呼出側で応答型を変更できない。
    expectTypeOf(bgmSetRepeatMessage.send).returns.toEqualTypeOf<Promise<Result<string, AppError>>>();
  });

  it('bgmSetShuffleMessage の要求と応答を契約に固定する', () => {
    expectTypeOf(bgmSetShuffleMessage.send).toBeCallableWith(transport, { enabled: false });
    expectTypeOf(bgmSetShuffleMessage.send).returns.toEqualTypeOf<
      Promise<Result<BgmApplied, AppError>>
    >();
    // @ts-expect-error 契約外の入力は送信できない。
    expectTypeOf(bgmSetShuffleMessage.send).toBeCallableWith(transport, { invalid: true });
    // @ts-expect-error 呼出側で応答型を変更できない。
    expectTypeOf(bgmSetShuffleMessage.send).returns.toEqualTypeOf<Promise<Result<string, AppError>>>();
  });

  it('bgmSetTrackReasonMessage の要求と応答を契約に固定する', () => {
    expectTypeOf(bgmSetTrackReasonMessage.send).toBeCallableWith(transport, {
      trackUri: 'spotify:track:sample', reason: '選曲理由',
    });
    expectTypeOf(bgmSetTrackReasonMessage.send).returns.toEqualTypeOf<
      Promise<Result<BgmApplied, AppError>>
    >();
    // @ts-expect-error 契約外の入力は送信できない。
    expectTypeOf(bgmSetTrackReasonMessage.send).toBeCallableWith(transport, { invalid: true });
    // @ts-expect-error 呼出側で応答型を変更できない。
    expectTypeOf(bgmSetTrackReasonMessage.send).returns.toEqualTypeOf<Promise<Result<string, AppError>>>();
  });

});
