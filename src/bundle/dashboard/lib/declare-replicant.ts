import type NodeCG from '@nodecg/types';

import type { ReplicantName, ReplicantValues } from '@/application/replicant-access-contract';
import type { ClientReplicantLike } from '@/application/replicant-subscription';

// dashboard 全 panel 共有の Replicant 取得 port(多 panel 化)。
// 関心: global の nodecg から ClientReplicantLike<T> を返すことのみ。
// 同名 Replicant の宣言は NodeCG 内で idempotent(同一インスタンスを返す)であり、
// 7 つの panel iframe から重複宣言されても購読の重複・状態分裂を起こさない。
declare const nodecg: NodeCG.ClientAPI;

export const declareReplicant = <Name extends ReplicantName>(name: Name): ClientReplicantLike<ReplicantValues[Name]> =>
  nodecg.Replicant<ReplicantValues[Name]>(name);
