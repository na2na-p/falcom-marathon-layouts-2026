import type {
  LayoutDisplaySetPayload,
  PerformerAccountSetPayload,
  QrCodesSetPayload,
} from '@/application/graphics-display-settings-contract';
import { defineReplicantRead } from '@/application/replicant-subscription';

export type LayoutDisplaySettingsDTO = LayoutDisplaySetPayload;

export type PerformerAccountDisplayDTO = PerformerAccountSetPayload;

export type QrCodesDTO = QrCodesSetPayload;

export type GraphicsAssetsDTO = {
  readonly eventLogoUrl?: string | undefined;
  readonly runnerIconUrl?: string | undefined;
  readonly commentatorIconUrl?: string | undefined;
  readonly bgmIconUrl?: string | undefined;
};

export const layoutDisplaySettingsRead = defineReplicantRead<LayoutDisplaySettingsDTO>()('layoutDisplaySettings');

export const qrCodesRead = defineReplicantRead<QrCodesDTO>()('qrCodes');

export const performerAccountDisplayRead = defineReplicantRead<PerformerAccountDisplayDTO>()('performerAccountDisplay');

export const graphicsAssetsRead = defineReplicantRead<GraphicsAssetsDTO>()('graphicsAssets');
