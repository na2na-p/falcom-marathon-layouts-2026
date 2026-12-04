import type { CreatePerformerParams, PerformerDTO } from '@/domain/performer/performer';
import { Performer } from '@/domain/performer/performer';
import type { PerformerId } from '@/domain/performer/performer-id';
import { findDuplicates } from '@/domain/shared/find-duplicates';
import type { Result } from '@/domain/shared/result';
import { err, isErr, isOk, ok } from '@/domain/shared/result';

export class GamePerformers {
  private readonly performers: readonly Performer[];

  private constructor(performers: readonly Performer[]) {
    this.performers = Object.freeze([...performers]);
  }

  static create(params: readonly CreatePerformerParams[]): Result<GamePerformers, readonly string[]> {
    const results = params.map((param) => Performer.create(param));
    const duplicates = findDuplicates(params.map((param) => param.id));
    const messages = [
      ...results.flatMap((result) => isErr(result) ? result.error : []),
      ...(params.some((param) => param.role === 'runner') ? [] : ['走者(role=runner)が少なくとも1人必要です']),
      ...(duplicates.length === 0 ? [] : [`PerformerId が集約内で重複しています: ${duplicates.join(', ')}`]),
    ];
    if (messages.length > 0) return err(messages);
    return ok(new GamePerformers(results.flatMap((result) => isOk(result) ? [result.data] : [])));
  }

  get runners(): readonly Performer[] {
    return this.performers.filter((performer) => performer.role === 'runner');
  }

  runnerIds(): readonly PerformerId[] {
    return this.runners.map((performer) => performer.id);
  }

  toSnapshot(): readonly PerformerDTO[] {
    return this.performers.map((performer) => performer.toSnapshot());
  }
}
