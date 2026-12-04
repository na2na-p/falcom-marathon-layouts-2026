import { defineReplicantRead } from '@/application/replicant-subscription';

export type SentryClientConfigDTO = {
  readonly dsn: string;
  readonly environment: string;
  readonly release: string;
};

export const sentryClientConfigRead = defineReplicantRead<SentryClientConfigDTO>()('sentryClientConfig');
