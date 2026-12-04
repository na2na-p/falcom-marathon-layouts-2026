import type {
  MasterImportPayload,
  ImportResult as MasterImportResponse,
} from '@/application/master-catalog-import-contract';
import type { MasterCatalogSource } from '@/application/master-catalog-source';
import { reconcileImportedSchedule } from '@/application/reconcile-imported-schedule';
import { ensureRunForCurrent } from '@/application/run-lifecycle';
import type { ScheduleEndingStore } from '@/application/schedule-ending-store';
import type { Game } from '@/domain/game/game';
import { GameCatalog } from '@/domain/game/game-catalog';
import type { LiveSchedule } from '@/domain/progress/live-schedule';
import type { GameCatalogRepository } from '@/domain/repository/game-catalog-repository';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { RunRepository } from '@/domain/repository/run-repository';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';

type ImportBreakdown = MasterImportResponse['breakdown'];

type ImportResult = Omit<MasterImportResponse, 'mode'>;

type ImportMode = MasterImportPayload['mode'];

type ImportMasterAndReconcileScheduleUseCaseDeps = {
  readonly gateway: MasterCatalogSource;
  readonly scheduleEndingStore: ScheduleEndingStore;
  readonly repository: GameCatalogRepository;
  readonly liveScheduleRepository: LiveScheduleRepository;
  readonly runRepository: RunRepository;
};

const canonicalize = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  const sorted = Object.entries(value).toSorted(([a], [b]) =>
    a.localeCompare(b),
  );
  return `{${sorted
    .map(([key, child]) => `${JSON.stringify(key)}:${canonicalize(child)}`)
    .join(',')}}`;
};

const isSameGameContent = (a: Game, b: Game): boolean =>
  canonicalize(a.toSnapshot()) === canonicalize(b.toSnapshot());

const dedupeByLastWrite = (games: readonly Game[]): readonly Game[] => [
  ...new Map(games.map((game) => [game.id, game])).values(),
];

const incrementBreakdown = (
  acc: ImportBreakdown,
  kind: keyof ImportBreakdown,
): ImportBreakdown => ({ ...acc, [kind]: acc[kind] + 1 });

const calculateBreakdown = (
  mode: ImportMode,
  existing: GameCatalog,
  newGames: readonly Game[],
): ImportBreakdown => {
  const unique = dedupeByLastWrite(newGames);
  const zero: ImportBreakdown = { added: 0, updated: 0, skipped: 0 };
  if (mode === 'replace') return { ...zero, added: unique.length };
  return unique.reduce<ImportBreakdown>((acc, game) => {
    const found = existing.findById(game.id);
    if (found === undefined) return incrementBreakdown(acc, 'added');
    if (isSameGameContent(found, game)) return incrementBreakdown(acc, 'skipped');
    return incrementBreakdown(acc, 'updated');
  }, zero);
};

export class ImportMasterAndReconcileScheduleUseCase {
  constructor(private readonly deps: ImportMasterAndReconcileScheduleUseCaseDeps) {}

  async execute(mode: ImportMode): Promise<Result<ImportResult, AppError>> {
    const fetched = await this.deps.gateway.fetchMaster();
    if (isErr(fetched)) return fetched;

    const { games, skipped, skippedGameIds, warnings, scheduledTimings, backupGameIds, scheduleEnding } =
      fetched.data;

    const loaded = this.deps.repository.load();
    if (isErr(loaded)) return loaded;

    const importedIds = new Set<string>(games.map((game) => game.id));
    const presentIds = new Set([...importedIds, ...skippedGameIds]);
    const schedule = mode === 'diff' ? this.deps.liveScheduleRepository.load() : null;
    if (schedule !== null && isErr(schedule)) return schedule;
    const entries = schedule === null ? [] : schedule.data.toSnapshot().entries;
    const removed = entries.filter((entry) =>
      entry.status === 'scheduled' && !presentIds.has(entry.gameId),
    );
    const removedTitles = removed.flatMap((entry) => {
      const game = loaded.data.toSnapshot().games.find((item) => item.id === entry.gameId);
      return game === undefined ? [] : [game.title];
    });
    const edited = schedule === null ? null : removed.reduce<Result<LiveSchedule, AppError>>((result, entry) =>
      isErr(result) ? result : result.data.skip(entry.gameId), schedule);
    if (edited !== null && isErr(edited)) return edited;
    const referencedIds = new Set(entries.map((entry) => entry.gameId));
    const retained = loaded.data.toSnapshot().games.filter((game) =>
      referencedIds.has(game.id) || presentIds.has(game.id),
    );
    const retainedCatalog = GameCatalog.reconstruct({ games: retained });
    if (isErr(retainedCatalog)) return retainedCatalog;
    const nextCatalog = mode === 'diff'
      ? retainedCatalog.data.mergeDelta(games)
      : loaded.data.replaceAll(games);

    const saved = this.deps.repository.save(nextCatalog);
    if (isErr(saved)) return saved;

    if (edited !== null && removed.length > 0) {
      const savedSchedule = this.deps.liveScheduleRepository.save(edited.data);
      if (isErr(savedSchedule)) return savedSchedule;
    }

    // 進行再構成の失敗では取込成功の応答を変えない運用契約を維持する。
    reconcileImportedSchedule(
      this.deps.liveScheduleRepository, this.deps.repository, this.deps.runRepository,
      mode, scheduledTimings, backupGameIds, [...importedIds],
    );
    const reconciled = this.deps.liveScheduleRepository.load();
    if (!isErr(reconciled)) {
      ensureRunForCurrent(reconciled.data, this.deps.runRepository, this.deps.repository);
    }

    this.deps.scheduleEndingStore.save(scheduleEnding);

    const backupCount = backupGameIds.filter((id) => importedIds.has(id)).length;
    return ok({
      importedCount: games.length,
      breakdown: calculateBreakdown(mode, loaded.data, games),
      scheduleCount: games.length - backupCount,
      backupCount,
      warnings: [...skipped, ...warnings],
      removedTitles,
    });
  }
}
