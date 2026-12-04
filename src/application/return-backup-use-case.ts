import { createGameId } from '@/domain/game/game-id';
import type { LiveScheduleRepository } from '@/domain/repository/live-schedule-repository';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';

type ReturnBackupInput = { readonly gameId: string };
type ReturnBackupUseCaseDeps = {
  readonly liveScheduleRepository: LiveScheduleRepository;
};

export class ReturnBackupUseCase {
  constructor(private readonly deps: ReturnBackupUseCaseDeps) {}

  execute(input: ReturnBackupInput): Promise<Result<void, AppError>> {
    const gameId = createGameId(input.gameId);
    if (isErr(gameId)) return Promise.resolve(gameId);
    const loaded = this.deps.liveScheduleRepository.load();
    if (isErr(loaded)) return Promise.resolve(loaded);
    const returned = loaded.data.returnBackup(input.gameId);
    if (isErr(returned)) return Promise.resolve(returned);
    const saved = this.deps.liveScheduleRepository.save(returned.data);
    if (isErr(saved)) return Promise.resolve(saved);
    return Promise.resolve(ok(undefined));
  }
}
