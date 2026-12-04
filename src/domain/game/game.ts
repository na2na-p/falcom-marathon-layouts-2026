import type { AspectRatio } from '@/domain/game/aspect-ratio';
import { createAspectRatio } from '@/domain/game/aspect-ratio';
import { DEFAULT_GAME_ASPECT_RATIO } from '@/domain/game/aspect-ratio-values';
import type { GameId } from '@/domain/game/game-id';
import { createGameId } from '@/domain/game/game-id';
import { GamePerformers } from '@/domain/game/game-performers';
import type { CreatePerformerParams, Performer, PerformerDTO } from '@/domain/performer/performer';
import type { PerformerId } from '@/domain/performer/performer-id';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, isOk, ok } from '@/domain/shared/result';
import type { Duration } from '@/domain/time/duration';
import { createPositiveDuration } from '@/domain/time/duration';
import type { PrepTime } from '@/domain/time/prep-time';
import { createPrepTime } from '@/domain/time/prep-time';

// Replicant に載せるプレーン JSON 表現(VO/Entity を持たない)。toSnapshot ⇔ reconstruct で往復する
// 永続化境界の DTO。任意項目は値が無ければキー自体を持たせない。
export type GameDTO = {
  readonly id: string;
  readonly title: string;
  readonly category?: string;
  readonly platform?: string;
  readonly estimateSeconds: number;
  readonly defaultPrepSeconds: number;
  // 取り込み範囲のアスペクト比。graphics の取り込み範囲切替に使う
  // 表示メタで、未指定時は '16:9' を既定とする(現代ゲーム主流)。
  readonly aspectRatio?: AspectRatio;
  readonly performers: readonly PerformerDTO[];
};

// 集約生成パラメータ(raw 値)。VO の生成・検証は集約内で行う(集約外生成禁止)。
export type CreateGameParams = {
  readonly id: string;
  readonly title: string;
  readonly category?: string;
  readonly platform?: string;
  readonly estimateSeconds: number;
  readonly defaultPrepSeconds: number;
  // 表示メタの取り込み範囲アスペクト比。未指定は '16:9' を既定にする。
  readonly aspectRatio?: string;
  readonly performers: readonly CreatePerformerParams[];
};

// 内部表現。任意項目は「キーは常在・値は undefined 可」で保持し、DTO 変換時にキー省略へ変換する。
type GameProps = {
  readonly id: GameId;
  readonly title: string;
  readonly category: string | undefined;
  readonly platform: string | undefined;
  readonly estimate: Duration;
  readonly defaultPrepTime: PrepTime;
  // 表示メタの取り込み範囲アスペクト比(未指定は既定 '16:9' を VO で保持)。
  readonly aspectRatio: AspectRatio;
  readonly performers: GamePerformers;
};

// ゲーム(マスタ1件)を表す集約ルート。不変な GameId を持ち、VO/Entity を
// コンポジションで保持する。フィールド整合性(不変条件)の担保を自身の責務とする。
export class Game {
  private constructor(private readonly props: GameProps) {}

  // 不変条件[予定時間が正・走者1人以上・PerformerId 集約内一意]を検証して生成する。
  // 複数違反は1つの VALIDATION エラーに集約して返す。VO は集約内で生成する(集約外生成禁止)。
  static create(params: CreateGameParams): Result<Game, AppError> {
    const idResult = createGameId(params.id);
    const estimateResult = createPositiveDuration(params.estimateSeconds);
    const prepResult = createPrepTime(params.defaultPrepSeconds);
    const performersResult = GamePerformers.create(params.performers);
    // aspectRatio 未指定は既定 '16:9'(現代主流)・指定済みは列挙妥当性を検証する。
    const aspectRatioResult = createAspectRatio(
      params.aspectRatio ?? DEFAULT_GAME_ASPECT_RATIO,
    );

    // VO レベルの違反メッセージ。
    const voMessages = [
      ...(isErr(idResult) ? [idResult.error.message] : []),
      ...(isErr(estimateResult) ? [estimateResult.error.message] : []),
      ...(isErr(prepResult) ? [prepResult.error.message] : []),
      ...(isErr(performersResult) ? [...performersResult.error] : []),
      ...(isErr(aspectRatioResult) ? [aspectRatioResult.error.message] : []),
    ];

    const messages = voMessages;
    if (messages.length > 0) {
      return err(appError('VALIDATION', messages.join(' / ')));
    }

    // messages が空であれば全 VO は妥当。型を絞るための分岐(到達不能だが防御的に扱う)。
    if (
      !isOk(idResult) ||
      !isOk(estimateResult) ||
      !isOk(prepResult) ||
      !isOk(performersResult) ||
      !isOk(aspectRatioResult)
    ) {
      return err(appError('INTERNAL', 'Game の不変条件判定が不整合です'));
    }

    return ok(
      new Game({
        id: idResult.data,
        title: params.title,
        category: params.category,
        platform: params.platform,
        estimate: estimateResult.data,
        defaultPrepTime: prepResult.data,
        aspectRatio: aspectRatioResult.data,
        performers: performersResult.data,
      }),
    );
  }

  // 永続化済み DTO から復元する。DTO は取込パラメータと構造的に同一のため同一不変条件で再検証し、
  // 復元不能(不変条件違反)は error とする。
  static reconstruct(dto: GameDTO): Result<Game, AppError> {
    return Game.create(dto);
  }

  get id(): GameId {
    return this.props.id;
  }

  get title(): string {
    return this.props.title;
  }

  get category(): string | undefined {
    return this.props.category;
  }

  get platform(): string | undefined {
    return this.props.platform;
  }

  get estimate(): Duration {
    return this.props.estimate;
  }

  get defaultPrepTime(): PrepTime {
    return this.props.defaultPrepTime;
  }

  get runners(): readonly Performer[] {
    return this.props.performers.runners;
  }

  runnerIds(): readonly PerformerId[] {
    return this.props.performers.runnerIds();
  }

  toSnapshot(): GameDTO {
    return {
      id: this.props.id,
      title: this.props.title,
      estimateSeconds: this.props.estimate,
      defaultPrepSeconds: this.props.defaultPrepTime,
      // 既定 '16:9' を含め常に出力(往復復元時の挙動を 1 通りに固定する)。
      aspectRatio: this.props.aspectRatio,
      performers: this.props.performers.toSnapshot(),
      ...(this.props.category !== undefined
        ? { category: this.props.category }
        : {}),
      ...(this.props.platform !== undefined
        ? { platform: this.props.platform }
        : {}),
    };
  }
}
