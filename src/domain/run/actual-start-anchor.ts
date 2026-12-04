import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isOk, ok } from '@/domain/shared/result';
import type { WallClockTime } from '@/domain/time/wall-clock-time';
import {
  createWallClockTime,
  isNotFutureOf,
} from '@/domain/time/wall-clock-time';

// Replicant に載せるプレーン JSON 表現。toSnapshot ⇔ reconstruct で往復する永続化境界の DTO。
// 日時は ISO 8601(タイムゾーン付き)。Game との対応は集約ルート Run.gameId が single source。
export type ActualStartAnchorDTO = {
  readonly actualStartTime: string;
};

type ActualStartAnchorProps = {
  readonly actualStartTime: WallClockTime;
};

// Run 集約内 Entity(不変)。値編集メソッドを持たず、誤スタート訂正は Run が破棄+再生成する。
// 一次データ(壁時計の実測値)を不変条件「未来時刻でない」だけ強制して保持する。
// Game との対応は集約ルート Run.gameId が single source(アンカー側に gameId は持たない・冗長排除)。
export class ActualStartAnchor {
  private constructor(private readonly props: ActualStartAnchorProps) {}

  // 検証済み WallClockTime を受け取り、未来時刻でないことだけ確認する。
  // (actualStartTime の VO 構築は集約ルート Run 側で済んでいる前提)
  static create(
    actualStartTime: WallClockTime,
    now: WallClockTime,
  ): Result<ActualStartAnchor, AppError> {
    if (!isNotFutureOf(actualStartTime, now)) {
      return err(
        appError(
          'VALIDATION',
          '実開始時刻は未来時刻にできない(actualStartTime は now 以下である必要がある)',
        ),
      );
    }
    return ok(new ActualStartAnchor({ actualStartTime }));
  }

  // 永続化済み DTO から復元する。Run.reconstruct からのみ呼ばれる集約内 API。
  // Replicant validation 通過済みでも VO 不変条件違反は型表現上失敗可能とし、Result で返す
  // (例外を投げない)。
  static reconstruct(dto: ActualStartAnchorDTO): Result<ActualStartAnchor, AppError> {
    const anchorResult = createWallClockTime(dto.actualStartTime);
    if (!isOk(anchorResult)) {
      return err(
        appError(
          'VALIDATION',
          `ActualStartAnchor 復元失敗: actualStartTime が不正(${anchorResult.error.message})`,
        ),
      );
    }
    return ok(
      new ActualStartAnchor({
        actualStartTime: anchorResult.data,
      }),
    );
  }

  get actualStartTime(): WallClockTime {
    return this.props.actualStartTime;
  }

  toSnapshot(): ActualStartAnchorDTO {
    return {
      actualStartTime: this.props.actualStartTime,
    };
  }
}
