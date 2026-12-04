import type { InfoBarDisplayMode } from '@/domain/infobar/info-bar-display-mode';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isOk, ok } from '@/domain/shared/result';
import type { Duration } from '@/domain/time/duration';
import { createPositiveDuration } from '@/domain/time/duration';

// rotationIntervalSeconds は parallel 時はキー自体を省略する(parallel では rotationInterval を持たない不変条件)。
export type InfoBarSettingsDTO = {
  readonly items: readonly string[];
  readonly displayMode: InfoBarDisplayMode;
  readonly rotationIntervalSeconds?: number;
};

type InfoBarSettingsProps = {
  readonly items: readonly string[];
  readonly displayMode: InfoBarDisplayMode;
  readonly rotationInterval: Duration | undefined;
};

// rotation 時のみ正の Duration を返し、parallel 時は rotationIntervalSeconds 指定を無視して undefined を返す。
// rotation で未指定/非正は VALIDATION で拒否する(不変条件: rotation⇒rotationInterval>0)。
const resolveRotationInterval = (
  mode: InfoBarDisplayMode,
  rotationIntervalSeconds: number | undefined,
): Result<Duration | undefined, AppError> => {
  if (mode === 'parallel') return ok(undefined);
  if (rotationIntervalSeconds === undefined) {
    return err(
      appError(
        'VALIDATION',
        'InfoBarSettings: rotation モードでは切替間隔(rotationIntervalSeconds)が必須です',
      ),
    );
  }
  const durationResult = createPositiveDuration(rotationIntervalSeconds);
  if (!isOk(durationResult)) return err(durationResult.error);
  return ok(durationResult.data);
};

// 情報バー設定 集約。システムに 1 つだけ存在する singleton 概念のため識別子を持たない。
// 表示モード(parallel/rotation)と切替間隔・文言項目を整合的に管理し、不変条件
// [rotation 時のみ rotationInterval が正・items は空でも許容(空表示)]の担保を自身の責務とする。
// 状態は不変で更新系は新インスタンスを返す。
export class InfoBarSettings {
  private readonly props: InfoBarSettingsProps;

  private constructor(props: InfoBarSettingsProps) {
    this.props = { ...props, items: Object.freeze([...props.items]) };
  }

  // 文言項目・表示モード・(ローテ時の)切替間隔から生成する。
  // rotation のとき rotationIntervalSeconds は必須かつ正、parallel のとき rotationIntervalSeconds は無視。
  static create(
    items: readonly string[],
    mode: InfoBarDisplayMode,
    rotationIntervalSeconds?: number,
  ): Result<InfoBarSettings, AppError> {
    const intervalResult = resolveRotationInterval(mode, rotationIntervalSeconds);
    if (!isOk(intervalResult)) return err(intervalResult.error);
    return ok(
      new InfoBarSettings({
        items,
        displayMode: mode,
        rotationInterval: intervalResult.data,
      }),
    );
  }

  toSnapshot(): InfoBarSettingsDTO {
    // exactOptionalPropertyTypes 下では undefined 代入でなくキー省略で「未指定」を表す。
    return {
      items: this.props.items,
      displayMode: this.props.displayMode,
      ...(this.props.rotationInterval !== undefined
        ? { rotationIntervalSeconds: this.props.rotationInterval }
        : {}),
    };
  }
}
