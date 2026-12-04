import type { z } from 'zod';

import type { AppError } from '@/domain/shared/app-error';
import { parseToResult } from '@/domain/shared/parse-result';
import type { Result } from '@/domain/shared/result';

export type MessageTransport = <Response>(
  name: string,
  payload: unknown,
) => Promise<Result<Response, AppError>>;

type MessageOperation<Name extends string, Schema extends z.ZodType, Response> = {
  readonly name: Name;
  readonly requestSchema: Schema;
  readonly parse: (payload: unknown) => Result<z.infer<Schema>, AppError>;
  readonly send: (transport: MessageTransport, payload: z.infer<Schema>) => Promise<Result<Response, AppError>>;
};

export const defineMessageOperation = <Response>() => <const Name extends string, Schema extends z.ZodType>(
  name: Name,
  requestSchema: Schema,
): MessageOperation<Name, Schema, Response> => ({
  name,
  requestSchema,
  parse: (payload: unknown): Result<z.infer<Schema>, AppError> => parseToResult(requestSchema, payload),
  send: (transport: MessageTransport, payload: z.infer<Schema>): Promise<Result<Response, AppError>> =>
    transport<Response>(name, payload),
});
