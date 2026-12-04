import type { Mock } from 'vitest';
import { vi } from 'vitest';

import type { ReplicantName, ReplicantValues } from '@/application/replicant-access-contract';
import type { ClientReplicantLike } from '@/application/replicant-subscription';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import { createNamedReplicantCells } from '@/test/named-replicant-store';

export const createClientReplicantFixture = <T>(initial: T | undefined): {
  readonly replicant: ClientReplicantLike<T>;
  readonly update: (next: T | undefined) => void;
} => {
  const value: MutableRef<T | undefined> = { current: initial };
  const listeners: MutableRef<readonly ((next: T | undefined) => void)[]> = { current: [] };
  return {
    replicant: {
      get value(): T | undefined { return value.current; },
      on: (_event, listener): void => {
        // eslint-disable-next-line functional/immutable-data -- 購読した関数だけに更新を届けるため
        listeners.current = [...listeners.current, listener];
      },
      off: (_event, listener): void => {
        // eslint-disable-next-line functional/immutable-data -- 購読解除後の通知を防ぐため
        listeners.current = listeners.current.filter((entry) => entry !== listener);
      },
    },
    update: (next): void => {
      // eslint-disable-next-line functional/immutable-data -- 次の描画と変更通知が同じ値を読むため
      value.current = next;
      listeners.current.forEach((listener) => { listener(next); });
    },
  };
};

type ClientReplicants = {
  readonly [Name in ReplicantName]: ClientReplicantLike<ReplicantValues[Name]>;
};

export const createClientReplicantDeclaration = (replicants: Partial<ClientReplicants>): {
  readonly declare: <Name extends ReplicantName>(name: Name) => ClientReplicantLike<ReplicantValues[Name]>;
  readonly calls: Mock<(name: ReplicantName) => void>;
} => {
  const calls = vi.fn<(name: ReplicantName) => void>();
  const store: ClientReplicants = { ...createNamedReplicantCells({}), ...replicants };
  const declare = <Name extends ReplicantName>(name: Name): ClientReplicantLike<ReplicantValues[Name]> => {
    calls(name);
    return store[name];
  };
  return { declare, calls };
};
