import { describe, expectTypeOf, it } from 'vitest';

import type { BgmStatusDTO } from '@/application/bgm-playback-read-contract';
import type { ClientReplicantLike } from '@/application/replicant-subscription';
import type { TimerDisplayDTO } from '@/application/run-observation-contract';
import { declareReplicant as declareDashboardReplicant } from '@/bundle/dashboard/lib/declare-replicant';
import type { WireServerAPILike } from '@/bundle/extension/wire';
import { declareReplicant as declareGraphicsReplicant } from '@/bundle/graphics/lib/declare-replicant';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';
import { createNamedReplicantCells, createNamedReplicantDeclaration } from '@/test/named-replicant-store';

const declare: WireServerAPILike['Replicant'] =
  createNamedReplicantDeclaration(createNamedReplicantCells({})).declare;

describe('Replicant の名前と値の契約', () => {
  it('名前からストアの型が決まり、未知の名前と別の値型を拒む', () => {
    const bgm = declare('bgmStatus');
    const timer = declare('timerDisplay');
    expectTypeOf(bgm).toEqualTypeOf<ReplicantValueStore<BgmStatusDTO>>();
    expectTypeOf(timer).toEqualTypeOf<ReplicantValueStore<TimerDisplayDTO>>();
    expectTypeOf<'unknownReplicant'>().not.toExtend<Parameters<typeof declare>[0]>();
    expectTypeOf(bgm).not.toExtend<ReplicantValueStore<number>>();
    expectTypeOf(declareDashboardReplicant<'bgmStatus'>).returns.toEqualTypeOf<ClientReplicantLike<BgmStatusDTO>>();
    expectTypeOf(declareGraphicsReplicant<'timerDisplay'>).returns.toEqualTypeOf<
      ClientReplicantLike<TimerDisplayDTO>
    >();
    expectTypeOf<'unknownReplicant'>().not.toExtend<Parameters<typeof declareDashboardReplicant>[0]>();
    expectTypeOf<'unknownReplicant'>().not.toExtend<Parameters<typeof declareGraphicsReplicant>[0]>();
    expectTypeOf<{ readonly bgmStatus: number }>().not.toExtend<Parameters<typeof createNamedReplicantCells>[0]>();
  });
});
