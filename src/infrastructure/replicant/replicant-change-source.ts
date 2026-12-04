export type ReplicantChangeSource<T> = {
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
