import type { ScheduleEndingDTO } from '@/application/master-catalog-source';
import { defineReplicantRead } from '@/application/replicant-subscription';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';

export const gameCatalogRead = defineReplicantRead<GameCatalogDTO>()('gameCatalog');

export const scheduleEndingRead = defineReplicantRead<ScheduleEndingDTO | null>()('scheduleEnding');
