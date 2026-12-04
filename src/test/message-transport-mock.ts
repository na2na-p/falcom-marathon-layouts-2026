import type { Mock } from 'vitest';
import { vi } from 'vitest';

import type { MessageTransport } from '@/application/message-operation';
import { createNodecgSendMessage } from '@/bundle/dashboard/lib/nodecg-send-message';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

type Send = (name: string, payload: unknown) => Promise<Result<unknown, AppError>>;

export const createMessageTransportMock = (): {
  readonly transport: MessageTransport;
  readonly send: Mock<Send>;
} => {
  const send = vi.fn<Send>();
  const transport = createNodecgSendMessage((name, payload, reply) => {
    void send(name, payload).then(
      (response) => { reply(null, response); },
      (cause: unknown) => { reply(cause, undefined); },
    );
  });
  return { transport, send };
};
