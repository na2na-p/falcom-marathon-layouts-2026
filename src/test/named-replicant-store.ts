import type { Mock } from 'vitest';
import { vi } from 'vitest';

import type { ReplicantName, ReplicantValues } from '@/application/replicant-access-contract';
import type { MutableRef } from '@/bundle/extension/mutable-ref';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

export type ChangeReplicantLike<Data> = ReplicantValueStore<Data> & {
  readonly on: Mock<(event: 'change', handler: (next: Data | undefined) => void) => void>;
  readonly off: Mock<(event: 'change', handler: (next: Data | undefined) => void) => void>;
  readonly emit: (next: Data | undefined) => void;
};

export const createReplicantCell = <Data>(initial: Data | undefined): ChangeReplicantLike<Data> => {
  const value: MutableRef<Data | undefined> = { current: initial };
  const listeners: MutableRef<readonly ((next: Data | undefined) => void)[]> = { current: [] };
  const on = vi.fn<(event: 'change', handler: (next: Data | undefined) => void) => void>((_event, listener) => {
    // eslint-disable-next-line functional/immutable-data -- 解除対象と同じ購読関数を保持するため
    listeners.current = [...listeners.current, listener];
  });
  const off = vi.fn<(event: 'change', handler: (next: Data | undefined) => void) => void>((_event, listener) => {
    // eslint-disable-next-line functional/immutable-data -- 解除後の通知を防ぐため
    listeners.current = listeners.current.filter((entry) => entry !== listener);
  });
  const emit = (next: Data | undefined): void => {
    // eslint-disable-next-line functional/immutable-data -- SDK と同じ書込口で通知するため
    value.current = next;
    listeners.current.forEach((listener) => { listener(next); });
  };
  return {
    get value(): Data | undefined { return value.current; },
    set value(next: Data | undefined) { emit(next); },
    on, off, emit,
  };
};

export type NamedReplicantCells = {
  readonly [Name in ReplicantName]: ReturnType<typeof createReplicantCell<ReplicantValues[Name]>>;
};

export type ReplicantInitialValues = Partial<{
  readonly [Name in ReplicantName]: ReplicantValues[Name] | undefined;
}>;

export const buildNamedReplicantCells = (
  create: <Name extends ReplicantName>(name: Name) => ChangeReplicantLike<ReplicantValues[Name]>,
): NamedReplicantCells => ({
  activeRun: create('activeRun'),
  bgmBarFrameOnly: create('bgmBarFrameOnly'),
  bgmPlaybackModes: create('bgmPlaybackModes'),
  bgmStatus: create('bgmStatus'),
  bgmTrackReasons: create('bgmTrackReasons'),
  currentGameId: create('currentGameId'),
  gameCatalog: create('gameCatalog'),
  graphicsAssets: create('graphicsAssets'),
  infoBarSettings: create('infoBarSettings'),
  layoutDisplaySettings: create('layoutDisplaySettings'),
  liveSchedule: create('liveSchedule'),
  performerAccountDisplay: create('performerAccountDisplay'),
  qrCodes: create('qrCodes'),
  runScheduleView: create('runScheduleView'),
  scheduleEnding: create('scheduleEnding'),
  sentryClientConfig: create('sentryClientConfig'),
  spotifyLink: create('spotifyLink'),
  timerDisplay: create('timerDisplay'),
  waitingScheduleView: create('waitingScheduleView'),
});

export const createNamedReplicantCells = (initial: ReplicantInitialValues): NamedReplicantCells =>
  buildNamedReplicantCells((name) => createReplicantCell<ReplicantValues[typeof name]>(initial[name]));

export type NamedReplicantDeclaration = {
  readonly declare: <Name extends ReplicantName>(name: Name, options?: {
    readonly defaultValue?: ReplicantValues[Name];
    readonly persistent?: boolean;
    readonly schemaPath?: string;
  }) => NamedReplicantCells[Name];
  readonly read: <Name extends ReplicantName>(name: Name) => NamedReplicantCells[Name];
  readonly calls: Mock<(name: ReplicantName, options: unknown) => void>;
};

export const createNamedReplicantDeclaration = (cells: NamedReplicantCells): NamedReplicantDeclaration => {
  const calls = vi.fn<(name: ReplicantName, options: unknown) => void>();
  const declared: MutableRef<ReadonlySet<ReplicantName>> = { current: new Set() };
  const declare: NamedReplicantDeclaration['declare'] = (name, options) => {
    calls(name, options);
    const cell = cells[name];
    if (!declared.current.has(name) && cell.value === undefined && options?.defaultValue !== undefined) {
      // eslint-disable-next-line functional/immutable-data -- 初回宣言だけ SDK の既定値を適用するため
      cell.value = options.defaultValue;
    }
    // eslint-disable-next-line functional/immutable-data -- 二度目の宣言で既定値に戻さないため
    declared.current = new Set([...declared.current, name]);
    return cell;
  };
  const read: NamedReplicantDeclaration['read'] = (name) => cells[name];
  return { declare, read, calls };
};
