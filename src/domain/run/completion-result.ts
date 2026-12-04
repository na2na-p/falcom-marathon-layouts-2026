import type { ConfirmedRunnerResult } from '@/domain/run/confirmed-runner-result';
import type { Duration } from '@/domain/time/duration';
import type { WallClockTime } from '@/domain/time/wall-clock-time';

// 内部 props は hasAnchor 真偽で2形態を判別する。
// hasAnchor=false の場合は完了吸収値を一切持たない(型レベルで表現する)。
type CompletionResultProps =
  | { readonly hasAnchor: false }
  | {
      readonly hasAnchor: true;
      readonly actualStartTime: WallClockTime;
      readonly completedAt: WallClockTime;
      readonly finalElapsed: Duration | undefined;
      readonly runnerResults: readonly ConfirmedRunnerResult[] | undefined;
    };

// Run / LiveSchedule の集約間で完了吸収値を伝搬する VO。
// 不変条件: hasAnchor=false の場合 actualStartTime/finalElapsed/runnerResults は常に未設定。
// hasAnchor=true の場合のみ actualStartTime が必須で、finalElapsed/runnerResults は任意。
// アンカー有無の判定根拠を集約境界で二重化せず、本 VO を経由して伝搬させる。
export class CompletionResult {
  private constructor(private readonly props: CompletionResultProps) {}

  // アンカー無し(Run.start 未完了 or 復元不能等)を表す CompletionResult を返す。
  static withoutAnchor(): CompletionResult {
    return new CompletionResult({ hasAnchor: false });
  }

  // アンカー有り(完了吸収値を持つ)CompletionResult を構築する。
  // 個別走者結果は呼び出し側で confirmed のみ抽出済みの前提(Run.toCompletionResult で組み立てる)。
  // completedAt は壁時計の完了瞬間で、一時停止累積・補正を含むゲーム経過からは復元できないため必須で持つ。
  static withAnchor(params: {
    readonly actualStartTime: WallClockTime;
    readonly completedAt: WallClockTime;
    readonly finalElapsed?: Duration;
    readonly runnerResults?: readonly ConfirmedRunnerResult[];
  }): CompletionResult {
    return new CompletionResult({
      hasAnchor: true,
      actualStartTime: params.actualStartTime,
      completedAt: params.completedAt,
      finalElapsed: params.finalElapsed,
      runnerResults: params.runnerResults === undefined
        ? undefined
        : Object.freeze(params.runnerResults.map((runner) => Object.freeze({ ...runner }))),
    });
  }

  // アンカー有無の真偽。ProgressEntry.transitionTo は
  // この値で finished 遷移可否を判定し、不変条件「アンカー無しは finished にできない」を担保する。
  get hasAnchor(): boolean {
    return this.props.hasAnchor;
  }

  get actualStartTime(): WallClockTime | undefined {
    return this.props.hasAnchor ? this.props.actualStartTime : undefined;
  }

  // 壁時計の完了瞬間。Calculator の後続 seed の唯一の起点になる。
  get completedAt(): WallClockTime | undefined {
    return this.props.hasAnchor ? this.props.completedAt : undefined;
  }

  get finalElapsed(): Duration | undefined {
    return this.props.hasAnchor ? this.props.finalElapsed : undefined;
  }

  get runnerResults(): readonly ConfirmedRunnerResult[] | undefined {
    return this.props.hasAnchor ? this.props.runnerResults : undefined;
  }
}
