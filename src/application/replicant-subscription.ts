export type ClientReplicantLike<T> = {
  readonly value: T | undefined;
  readonly on: (
    event: 'change',
    handler: (newValue: T | undefined) => void,
  ) => void;
  readonly off: (
    event: 'change',
    handler: (newValue: T | undefined) => void,
  ) => void;
};

type ReplicantRead<Name extends string, Data> = {
  readonly name: Name;
  readonly declare: (
    declareReplicant: (name: Name) => ClientReplicantLike<Data>,
  ) => ClientReplicantLike<Data>;
};

export const defineReplicantRead = <Data>() => <const Name extends string>(name: Name): ReplicantRead<Name, Data> => ({
  name,
  declare: (declareReplicant: (name: Name) => ClientReplicantLike<Data>): ClientReplicantLike<Data> =>
    declareReplicant(name),
});
