import { describe, expectTypeOf, it } from 'vitest';

import type { MessageTransport } from '@/application/message-operation';
import type { SpotifyBeginAuthResultDTO } from '@/application/spotify-authorization-contract';
import { spotifyBeginAuthMessage } from '@/application/spotify-authorization-contract';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

const transport: MessageTransport = () => { throw new Error('型検証で送信は実行しない'); };

describe('Spotify認可の送信契約', () => {
  it('spotifyBeginAuthMessage の要求と応答を契約に固定する', () => {
    expectTypeOf(spotifyBeginAuthMessage.send).toBeCallableWith(transport, { origin: 'http://localhost:9090' });
    expectTypeOf(spotifyBeginAuthMessage.send).returns.toEqualTypeOf<
      Promise<Result<SpotifyBeginAuthResultDTO, AppError>>
    >();
    // @ts-expect-error 契約外の入力は送信できない。
    expectTypeOf(spotifyBeginAuthMessage.send).toBeCallableWith(transport, { invalid: true });
    // @ts-expect-error 呼出側で応答型を変更できない。
    expectTypeOf(spotifyBeginAuthMessage.send).returns.toEqualTypeOf<Promise<Result<string, AppError>>>();
  });

});
