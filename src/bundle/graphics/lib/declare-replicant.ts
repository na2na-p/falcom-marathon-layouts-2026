import type NodeCG from '@nodecg/types';

import type { ReplicantName, ReplicantValues } from '@/application/replicant-access-contract';
import type { ClientReplicantLike } from '@/application/replicant-subscription';

// graphics 3 entry(waiting/single/race)共有の Replicant 取得 port。
// 関心: global の nodecg から ClientReplicantLike<T> を返すことのみ。
// 同名 Replicant の宣言は NodeCG 内で idempotent(同一インスタンスを返す)であり、
// entry が別 URL でロードされても購読の重複・状態分裂は起こさない(dashboard と同方針)。
declare const nodecg: NodeCG.ClientAPI;

export const declareReplicant = <Name extends ReplicantName>(name: Name): ClientReplicantLike<ReplicantValues[Name]> =>
  nodecg.Replicant<ReplicantValues[Name]>(name);
