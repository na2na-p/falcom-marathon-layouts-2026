import { defineReplicantRead } from '@/application/replicant-subscription';

type BgmTrackReasonEntryDTO = {
  readonly trackUri: string;
  readonly reason: string;
};

export type BgmTrackReasonsDTO = {
  readonly entries: readonly BgmTrackReasonEntryDTO[];
};

export const bgmTrackReasonsRead = defineReplicantRead<BgmTrackReasonsDTO>()('bgmTrackReasons');
