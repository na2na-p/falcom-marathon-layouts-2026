import type { PerformerId } from '@/domain/performer/performer-id';
import type { RunnerStateDTO } from '@/domain/run/runner-state';
import { RunnerState } from '@/domain/run/runner-state';
import type { RunnerStatus } from '@/domain/run/runner-status';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isOk, ok } from '@/domain/shared/result';

// updateById の失敗種別。対象走者不在 (notFound) と transform 由来の AppError を区別する。
// 不在時のメッセージは呼出 method ごとに異なる (Run.startRunner: … / Run.finishRunner: … 等) ため、
// FCC は不在を型で通知するに留め、NOT_FOUND メッセージ組立は Run 集約本体に残す (関心の分離)。
export type RunnerStateUpdateFailure =
  | { readonly kind: 'notFound' }
  | { readonly kind: 'error'; readonly error: AppError };

// 走者の一意性は Run で検証するため、この列では再検証しない。
export class RunnerStateList {
  private readonly states: readonly RunnerState[];

  private constructor(states: readonly RunnerState[]) {
    this.states = Object.freeze([...states]);
  }

  // 集約 (Run) 内専用の生成口。検証済み RunnerState 群を順序保持で受け取り組み立てる。
  static fromStates(states: readonly RunnerState[]): RunnerStateList {
    return new RunnerStateList(states);
  }

  // 永続化 DTO 配列から復元する。各要素を RunnerState.reconstruct で復元し、最初のエラーで短絡する。
  static reconstruct(
    dtos: readonly RunnerStateDTO[],
  ): Result<RunnerStateList, AppError> {
    const results = dtos.map((dto) => RunnerState.reconstruct(dto));
    const firstErr = results.find((r) => !isOk(r));
    if (firstErr !== undefined && !isOk(firstErr)) return err(firstErr.error);
    return ok(
      new RunnerStateList(results.flatMap((r) => (isOk(r) ? [r.data] : []))),
    );
  }

  // 内包する RunnerState 列を順序保持で取り出す (集約の read 射影・DTO 変換以外の参照用)。
  toArray(): readonly RunnerState[] {
    return this.states;
  }

  // 順序保持のまま DTO 配列へ変換する (Run.toSnapshot が内包する)。
  toSnapshot(): readonly RunnerStateDTO[] {
    return this.states.map((rs) => rs.toSnapshot());
  }

  // 各走者の status を順序保持で射影する (derived timerStatus 算出に用いる)。
  statuses(): readonly RunnerStatus[] {
    return this.states.map((rs) => rs.status);
  }

  // 走者が 0 件か。構造的には Run.create が 1 以上を強制するが、集約側の防御判定で参照する。
  isEmpty(): boolean {
    return this.states.length === 0;
  }

  // いずれかの走者が述語を満たすか。
  some(predicate: (rs: RunnerState) => boolean): boolean {
    return this.states.some(predicate);
  }

  // 全走者が述語を満たすか (0 件は true)。
  every(predicate: (rs: RunnerState) => boolean): boolean {
    return this.states.every(predicate);
  }

  // 対象走者を transform で差し替えた新リストを返す。対象不在は notFound を、transform の失敗はその AppError を
  // 失敗種別に載せて返す (呼出側が NOT_FOUND / 委譲先エラーを組み立てる)。差し替えは先頭一致の
  // 1 件のみ (findIndex + 位置指定と同一セマンティクス)。
  updateById(
    performerId: PerformerId,
    transform: (rs: RunnerState) => Result<RunnerState, AppError>,
  ): Result<RunnerStateList, RunnerStateUpdateFailure> {
    const target = this.states.find((rs) => rs.performerId === performerId);
    if (target === undefined) return err({ kind: 'notFound' });
    const transformed = transform(target);
    if (!isOk(transformed)) {
      return err({ kind: 'error', error: transformed.error });
    }
    const targetIndex = this.states.indexOf(target);
    const next = this.states.map((rs, i) =>
      i === targetIndex ? transformed.data : rs,
    );
    return ok(new RunnerStateList(next));
  }

  // 全走者に Result-返す変換を適用し、最初のエラーで短絡した新リストを返す (bulk 遷移用)。
  mapAll(
    transform: (rs: RunnerState) => Result<RunnerState, AppError>,
  ): Result<RunnerStateList, AppError> {
    const results = this.states.map(transform);
    const firstErr = results.find((r) => !isOk(r));
    if (firstErr !== undefined && !isOk(firstErr)) return err(firstErr.error);
    return ok(
      new RunnerStateList(results.flatMap((r) => (isOk(r) ? [r.data] : []))),
    );
  }

  // 全走者を未起動 (notStarted) 状態で作り直した新リストを返す (PerformerId と順序は保持)。
  // reset / restart の「走者状態を初期化して再 start を許す状態へ戻す」経路で用いる。
  resetAll(): RunnerStateList {
    return new RunnerStateList(
      this.states.map((rs) => RunnerState.create(rs.performerId)),
    );
  }
}
