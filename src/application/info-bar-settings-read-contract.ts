import { defineReplicantRead } from '@/application/replicant-subscription';
import type { InfoBarSettingsDTO } from '@/domain/infobar/info-bar-settings';

export const infoBarSettingsRead = defineReplicantRead<InfoBarSettingsDTO>()('infoBarSettings');
