import type { GameId } from '@/domain/game/game-id';
import { createGameId } from '@/domain/game/game-id';
import { createPerformerId } from '@/domain/performer/performer-id';
import type { ProgressStatus } from '@/domain/progress/progress-status';
import {
  canTransitionTo,
  createProgressStatus,
} from '@/domain/progress/progress-status';
import { ScheduledGamePlan } from '@/domain/progress/scheduled-game-plan';
import type { CompletionResult } from '@/domain/run/completion-result';
import type { ConfirmedRunnerResult } from '@/domain/run/confirmed-runner-result';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, isOk, ok } from '@/domain/shared/result';
import type { Duration } from '@/domain/time/duration';
import { createDuration } from '@/domain/time/duration';
import type { PrepTime } from '@/domain/time/prep-time';
import type { ScheduledStartTime } from '@/domain/time/scheduled-start-time';
import type { WallClockTime } from '@/domain/time/wall-clock-time';
import { createWallClockTime } from '@/domain/time/wall-clock-time';

// 走者1人分の完了結果(DTO)。秒は数値で持つ(Replicant 連携の単位を秒に固定する Duration と同方針)。
type RunnerResultDTO = {
  readonly performerId: string;
  readonly finishTimeSeconds: number;
};

// 任意項目は値が無ければキー自体を持たせない。完了吸収(actualStartTime 以降)は finished のみ。
// completedAt は壁時計の完了瞬間(ISO)。finalElapsedSeconds/finishTimeSeconds はゲーム経過
// (一時停止累積を除外し補正を含む)で壁時計完了とは一致しないため、逆算せず completedAt を直接保持する。
// overrideScheduledTime は手動上書きした開始予定時刻のマーカー単存値。実値の scheduledStartTime
// (既定/計算値)とは別フィールドで保持し、設定/解除で scheduledStartTime を巻き込まない(元値不変)。
// Calculator は effective = overrideScheduledTime ?? scheduledStartTime で seed を選択する。
// overridePrepTimeSeconds は同様に手動上書き準備時間のマーカー単存。Calculator は override 値を
// 優先採用し、未設定なら prepTimeSeconds(既定/計算値)へフォールバックする(prep/schedTime 対称)。
// isBackup は master「種別」列で「バックアップ」と分類された / 動的 insertBackup で挿入された
// entry を示す進行属性。Game 集約には属さない(LiveSchedule 側の関心)。既定 false は省略・true のみキーを保持。
export type ProgressEntryDTO = {
  readonly gameId: string;
  readonly status: ProgressStatus;
  readonly scheduledStartTime?: string;
  readonly overrideScheduledTime?: string;
  readonly prepTimeSeconds?: number;
  readonly overridePrepTimeSeconds?: number;
  readonly actualStartTime?: string;
  readonly completedAt?: string;
  readonly finalElapsedSeconds?: number;
  readonly runnerResults?: readonly RunnerResultDTO[];
  readonly isBackup?: boolean;
};

// 未検証の status を受けるため、検証済み DTO の型を生成入力には流用しない。
export type CreateProgressEntryParams = {
  readonly gameId: string;
  readonly status: string;
  readonly scheduledStartTime?: string;
  readonly overrideScheduledTime?: string;
  readonly prepTimeSeconds?: number;
  readonly overridePrepTimeSeconds?: number;
  readonly actualStartTime?: string;
  readonly completedAt?: string;
  readonly finalElapsedSeconds?: number;
  readonly runnerResults?: readonly RunnerResultDTO[];
  readonly isBackup?: boolean;
};

// 生成/復元用の raw 完了吸収値(DTO 構造の部分集合)。Entity 内 buildCompletion で検証する内部型。
// transitionTo は集約間 VO の CompletionResult を直接受け取るため、外部 export しない。
type CompletionRawInputs = {
  readonly actualStartTime?: string;
  readonly completedAt?: string;
  readonly finalElapsedSeconds?: number;
  readonly runnerResults?: readonly RunnerResultDTO[];
};

// 完了吸収の内部表現。finished 以外では全て未設定(undefined)。
// completedAt は markClosing 導入以前に永続化された entry には存在しないため、
// 復元境界では任意として扱う(欠落時の扱いは Calculator が warnings + chain 切断で明示する)。
type Completion = {
  readonly actualStartTime: WallClockTime | undefined;
  readonly completedAt: WallClockTime | undefined;
  readonly finalElapsed: Duration | undefined;
  readonly runnerResults: readonly ConfirmedRunnerResult[] | undefined;
};

type ProgressEntryProps = {
  readonly gameId: GameId;
  readonly status: ProgressStatus;
  readonly plan: ScheduledGamePlan;
  readonly actualStartTime: WallClockTime | undefined;
  readonly completedAt: WallClockTime | undefined;
  readonly finalElapsed: Duration | undefined;
  readonly runnerResults: readonly ConfirmedRunnerResult[] | undefined;
  // master の「種別=バックアップ」または LiveSchedule.insertBackup 由来の entry 判定。
  // 既定 false で生成し、永続化は true のときのみキーを持たせる(往復で false は省略表現に統一)。
  readonly isBackup: boolean;
};

// 完了吸収が空(全て未設定)の状態。finished 以外の状態が持つ既定値。
const emptyCompletion: Completion = {
  actualStartTime: undefined,
  completedAt: undefined,
  finalElapsed: undefined,
  runnerResults: undefined,
};

// 走者1人分の完了結果を検証して組み立てる。違反は集約のためメッセージ配列で返す。
const buildRunnerResult = (
  param: RunnerResultDTO,
): Result<ConfirmedRunnerResult, readonly string[]> => {
  const idResult = createPerformerId(param.performerId);
  const finishResult = createDuration(param.finishTimeSeconds);
  if (!isOk(idResult) || !isOk(finishResult)) {
    return err([
      ...(isErr(idResult) ? [idResult.error.message] : []),
      ...(isErr(finishResult) ? [finishResult.error.message] : []),
    ]);
  }
  return ok({ performerId: idResult.data, finishTime: finishResult.data });
};

// 走者結果配列を検証して組み立てる。1件でも違反があれば全違反メッセージを集約して返す。
const buildRunnerResults = (
  params: readonly RunnerResultDTO[],
): Result<readonly ConfirmedRunnerResult[], readonly string[]> => {
  const results = params.map(buildRunnerResult);
  const messages = results.flatMap((r) => (isErr(r) ? [...r.error] : []));
  if (messages.length > 0) return err(messages);
  return ok(results.flatMap((r) => (isOk(r) ? [r.data] : [])));
};

// 完了吸収を保持し得る状態(枠継続中の closing と確定済みの finished の 2 値)。
// closing は走者完走で計測停止した直後の枠継続状態で、アンカー/最終経過/走者結果を保持し続ける。
const carriesCompletion = (status: ProgressStatus): boolean =>
  status === 'finished' || status === 'closing';

// 状態に応じた完了吸収値を raw 入力から検証して組み立てる。
// finished / closing はアンカー(実開始時刻)必須・最終経過/走者結果は任意。他状態は完了吸収値を持てない。
const buildCompletionFromRaw = (
  status: ProgressStatus,
  inputs: CompletionRawInputs,
): Result<Completion, readonly string[]> => {
  const hasAny =
    inputs.actualStartTime !== undefined ||
    inputs.completedAt !== undefined ||
    inputs.finalElapsedSeconds !== undefined ||
    inputs.runnerResults !== undefined;

  if (!carriesCompletion(status)) {
    // 完了吸収は finished / closing のみ。他状態で値が来た場合は不変条件違反として弾く。
    return hasAny
      ? err([
          '完了(finished)/枠継続(closing)以外の状態では完了吸収値を保持できません',
        ])
      : ok(emptyCompletion);
  }

  if (inputs.actualStartTime === undefined) {
    return err([
      '完了(finished)/枠継続(closing)には実開始時刻(アンカー)が必要です',
    ]);
  }

  const anchorResult = createWallClockTime(inputs.actualStartTime);
  const completedAtResult =
    inputs.completedAt === undefined
      ? ok(undefined)
      : createWallClockTime(inputs.completedAt);
  const finalElapsedResult =
    inputs.finalElapsedSeconds === undefined
      ? ok(undefined)
      : createDuration(inputs.finalElapsedSeconds);
  const runnerResultsResult =
    inputs.runnerResults === undefined
      ? ok(undefined)
      : buildRunnerResults(inputs.runnerResults);

  const messages = [
    ...(isErr(anchorResult) ? [anchorResult.error.message] : []),
    ...(isErr(completedAtResult) ? [completedAtResult.error.message] : []),
    ...(isErr(finalElapsedResult) ? [finalElapsedResult.error.message] : []),
    ...(isErr(runnerResultsResult) ? [...runnerResultsResult.error] : []),
  ];
  if (messages.length > 0) return err(messages);

  // messages が空であれば全 VO は妥当。型を絞るための分岐(到達不能だが防御的に扱う)。
  if (
    !isOk(anchorResult) ||
    !isOk(completedAtResult) ||
    !isOk(finalElapsedResult) ||
    !isOk(runnerResultsResult)
  ) {
    return err(['完了吸収値の検証が不整合です']);
  }

  return ok({
    actualStartTime: anchorResult.data,
    completedAt: completedAtResult.data,
    finalElapsed: finalElapsedResult.data,
    runnerResults: runnerResultsResult.data,
  });
};

// LiveSchedule 集約内で「ゲーム1件の進行状態」を表す Entity。識別子(gameId)を持ち、
// 進行状態の遷移と完了吸収の整合性担保を自身の責務とする。状態は不変で、更新系は新インスタンスを返す。
export class ProgressEntry {
  private readonly props: ProgressEntryProps;

  private constructor(props: ProgressEntryProps) {
    this.props = {
      ...props,
      runnerResults: props.runnerResults === undefined ? undefined
        : Object.freeze(props.runnerResults.map((result) => Object.freeze({ ...result }))),
    };
  }

  // 不変条件[gameId/status の妥当性・完了吸収の整合(finished のみ・アンカー必須)]を検証して生成する。
  // 複数違反は1つの VALIDATION エラーに集約して返す。VO は Entity 内で生成する(集約外生成禁止)。
  static create(
    params: CreateProgressEntryParams,
  ): Result<ProgressEntry, AppError> {
    const gameIdResult = createGameId(params.gameId);
    const statusResult = createProgressStatus(params.status);
    const planResult = ScheduledGamePlan.create(params);
    // 完了吸収の検証は確定した status に依存するため、status が妥当なときのみ実施する。
    const completionResult: Result<Completion, readonly string[]> = isOk(
      statusResult,
    )
      ? buildCompletionFromRaw(statusResult.data, params)
      : ok(emptyCompletion);

    const messages = [
      ...(isErr(gameIdResult) ? [gameIdResult.error.message] : []),
      ...(isErr(statusResult) ? [statusResult.error.message] : []),
      ...(isErr(planResult) ? planResult.error : []),
      ...(isErr(completionResult) ? [...completionResult.error] : []),
    ];
    if (messages.length > 0) {
      return err(appError('VALIDATION', messages.join(' / ')));
    }

    // messages が空であれば全 VO は妥当。型を絞るための分岐(到達不能だが防御的に扱う)。
    if (
      !isOk(gameIdResult) ||
      !isOk(statusResult) ||
      !isOk(planResult) ||
      !isOk(completionResult)
    ) {
      return err(appError('INTERNAL', 'ProgressEntry の不変条件判定が不整合です'));
    }

    return ok(
      new ProgressEntry({
        gameId: gameIdResult.data,
        status: statusResult.data,
        plan: planResult.data,
        actualStartTime: completionResult.data.actualStartTime,
        completedAt: completionResult.data.completedAt,
        finalElapsed: completionResult.data.finalElapsed,
        runnerResults: completionResult.data.runnerResults,
        // 未指定(undefined)は schedule 扱い(false)を既定とする。
        isBackup: params.isBackup ?? false,
      }),
    );
  }

  get gameId(): GameId {
    return this.props.gameId;
  }

  get status(): ProgressStatus {
    return this.props.status;
  }

  // 手動上書きの開始予定時刻(マーカー単存)。値が存在すれば Calculator は再計算で潰さず
  // effective(= override ?? 既定/計算値の scheduledStartTime)として seed に尊重する。
  get overrideScheduledTime(): ScheduledStartTime | undefined {
    return this.props.plan.overrideScheduledTime;
  }

  // 手動上書きの準備時間。値が存在すれば Calculator は再計算で潰さず override 値を尊重する。
  get overridePrepTime(): PrepTime | undefined {
    return this.props.plan.overridePrepTime;
  }

  // 壁時計の完了瞬間。後続予定の再計算 seed の唯一の起点(ゲーム経過からの逆算はしない)。
  get completedAt(): WallClockTime | undefined {
    return this.props.completedAt;
  }

  // バックアップ進行 entry 判定。master「種別=バックアップ」または LiveSchedule.insertBackup 由来。
  // dashboard 側で schedule/backup 表示の振り分け・カウントに使う(Game 集約には属さない関心)。
  get isBackup(): boolean {
    return this.props.isBackup;
  }

  // 進行状態を遷移させた新インスタンスを返す。許可遷移の判定は ProgressStatus へ委譲する。
  // closing / finished への遷移は completion(CompletionResult VO)に完了吸収値を伴い(hasAnchor=true 必須)、
  // 他状態への遷移では完了吸収値を破棄する。CompletionResult は集約間で共通の伝搬型であり、
  // hasAnchor 不変条件を内包するため呼び出し側で hasAnchor 真偽を別途渡す必要は無い。
  // closing→finished の経路は、既に closing 状態で保持している吸収値を維持して finished に昇格させる
  // ため、completion を渡さない呼び出しは props 内の吸収値を再利用する(走者完走→自動 stop の後、
  // operator の明示的 advance で吸収値を再計測する余地は無いという設計判断)。
  // isBackup は entry 種別の識別子で遷移と独立な属性のため、status 変化で書き換えない(...props で保持)。
  transitionTo(
    next: ProgressStatus,
    completion?: CompletionResult,
  ): Result<ProgressEntry, AppError> {
    if (!canTransitionTo(this.props.status, next)) {
      return err(
        appError(
          'VALIDATION',
          `${this.props.status} から ${next} へは遷移できません`,
        ),
      );
    }

    const nextCarries = carriesCompletion(next);
    const prevCarries = carriesCompletion(this.props.status);

    if (!nextCarries) {
      // 完了吸収値は finished / closing のみ。他状態で hasAnchor=true の completion を受けたら不変条件違反。
      if (completion?.hasAnchor === true) {
        return err(
          appError(
            'VALIDATION',
            '完了(finished)/枠継続(closing)以外の状態では完了吸収値を保持できません',
          ),
        );
      }
      return ok(
        new ProgressEntry({
          ...this.props,
          status: next,
          actualStartTime: undefined,
          completedAt: undefined,
          finalElapsed: undefined,
          runnerResults: undefined,
        }),
      );
    }

    // 同一吸収値圏内(closing↔finished)で completion が省略された場合は既存吸収値を維持する。
    // 例: closing→finished の明示的 advance(吸収値の再計測は不要・stop 時の値をそのまま昇格させる)。
    if (prevCarries && completion === undefined) {
      return ok(
        new ProgressEntry({
          ...this.props,
          status: next,
        }),
      );
    }

    // closing / finished への新規遷移はアンカー(actualStartTime)必須。
    // hasAnchor=false / 未指定はアンカー欠落で違反。
    if (completion?.hasAnchor !== true) {
      return err(
        appError(
          'VALIDATION',
          '完了(finished)/枠継続(closing)には実開始時刻(アンカー)が必要です',
        ),
      );
    }

    return ok(
      new ProgressEntry({
        ...this.props,
        status: next,
        actualStartTime: completion.actualStartTime,
        completedAt: completion.completedAt,
        finalElapsed: completion.finalElapsed,
        runnerResults: completion.runnerResults,
      }),
    );
  }

  replaceCompletion(completion: CompletionResult): Result<ProgressEntry, AppError> {
    if (!carriesCompletion(this.props.status) || !completion.hasAnchor) {
      return err(appError('VALIDATION', '完了済みのエントリと実開始時刻が必要です'));
    }
    return ok(new ProgressEntry({
      ...this.props,
      finalElapsed: completion.finalElapsed,
      runnerResults: completion.runnerResults,
    }));
  }

  // 完了状態を通常遷移で戻すと操作ミスでも結果を失うため、明示的な巻き戻しに限定する。
  rewind(): ProgressEntry {
    return new ProgressEntry({
      ...this.props,
      status: 'scheduled',
      actualStartTime: undefined,
      completedAt: undefined,
      finalElapsed: undefined,
      runnerResults: undefined,
    });
  }

  get plan(): ScheduledGamePlan {
    return this.props.plan;
  }

  withPlan(plan: ScheduledGamePlan): ProgressEntry {
    return new ProgressEntry({ ...this.props, plan });
  }

  withScheduledStartTime(time: ScheduledStartTime): ProgressEntry {
    return this.withPlan(this.props.plan.withScheduledStartTime(time));
  }

  withOverrideScheduledTime(time: ScheduledStartTime): ProgressEntry {
    return this.withPlan(this.props.plan.withOverrideScheduledTime(time));
  }

  withClearedOverrideScheduledTime(): ProgressEntry {
    return this.withPlan(this.props.plan.withOverrideScheduledTime(undefined));
  }

  withOverridePrepTime(prepTime: PrepTime): ProgressEntry {
    return this.withPlan(this.props.plan.withOverridePrepTime(prepTime));
  }

  withClearedOverridePrepTime(): ProgressEntry {
    return this.withPlan(this.props.plan.withOverridePrepTime(undefined));
  }

  toSnapshot(): ProgressEntryDTO {
    return {
      gameId: this.props.gameId,
      status: this.props.status,
      ...this.props.plan.toSnapshot(),
      ...(this.props.actualStartTime !== undefined
        ? { actualStartTime: this.props.actualStartTime }
        : {}),
      ...(this.props.completedAt !== undefined
        ? { completedAt: this.props.completedAt }
        : {}),
      ...(this.props.finalElapsed !== undefined
        ? { finalElapsedSeconds: this.props.finalElapsed }
        : {}),
      ...(this.props.runnerResults !== undefined
        ? {
            runnerResults: this.props.runnerResults.map((r) => ({
              performerId: r.performerId,
              finishTimeSeconds: r.finishTime,
            })),
          }
        : {}),
      // 既定 false は省略・true のときだけキーを出力する(往復で false 表現を 1 通りに固定)。
      ...(this.props.isBackup ? { isBackup: true } : {}),
    };
  }
}
