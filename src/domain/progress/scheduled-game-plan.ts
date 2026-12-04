import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, isOk, ok } from '@/domain/shared/result';
import type { PrepTime } from '@/domain/time/prep-time';
import { createPrepTime } from '@/domain/time/prep-time';
import type { ScheduledStartTime } from '@/domain/time/scheduled-start-time';
import { createScheduledStartTime } from '@/domain/time/scheduled-start-time';

export type ScheduledGamePlanSnapshot = {
  readonly scheduledStartTime?: string;
  readonly overrideScheduledTime?: string;
  readonly prepTimeSeconds?: number;
  readonly overridePrepTimeSeconds?: number;
};

type ScheduledGamePlanValues = {
  readonly scheduledStartTime: ScheduledStartTime | undefined;
  readonly overrideScheduledTime: ScheduledStartTime | undefined;
  readonly prepTime: PrepTime | undefined;
  readonly overridePrepTime: PrepTime | undefined;
};

const selectEffectivePlanValue = <T>(defaultValue: T | undefined, override: T | undefined): T | undefined =>
  override ?? defaultValue;

export class ScheduledGamePlan {
  private constructor(private readonly values: ScheduledGamePlanValues) {}

  static create(params: ScheduledGamePlanSnapshot): Result<ScheduledGamePlan, readonly string[]> {
    const scheduledResult: Result<ScheduledStartTime | undefined, AppError> =
      params.scheduledStartTime === undefined
        ? ok(undefined)
        : createScheduledStartTime(params.scheduledStartTime);
    const overrideResult: Result<ScheduledStartTime | undefined, AppError> =
      params.overrideScheduledTime === undefined
        ? ok(undefined)
        : createScheduledStartTime(params.overrideScheduledTime);
    const prepResult: Result<PrepTime | undefined, AppError> =
      params.prepTimeSeconds === undefined
        ? ok(undefined)
        : createPrepTime(params.prepTimeSeconds);
    const overridePrepResult: Result<PrepTime | undefined, AppError> =
      params.overridePrepTimeSeconds === undefined
        ? ok(undefined)
        : createPrepTime(params.overridePrepTimeSeconds);
    const messages = [
      ...(isErr(scheduledResult) ? [scheduledResult.error.message] : []),
      ...(isErr(overrideResult) ? [overrideResult.error.message] : []),
      ...(isErr(prepResult) ? [prepResult.error.message] : []),
      ...(isErr(overridePrepResult) ? [overridePrepResult.error.message] : []),
    ];
    if (!isOk(scheduledResult) || !isOk(overrideResult) || !isOk(prepResult) || !isOk(overridePrepResult)) {
      return err(messages);
    }
    return ok(new ScheduledGamePlan({
      scheduledStartTime: scheduledResult.data,
      overrideScheduledTime: overrideResult.data,
      prepTime: prepResult.data,
      overridePrepTime: overridePrepResult.data,
    }));
  }

  get scheduledStartTime(): ScheduledStartTime | undefined {
    return this.values.scheduledStartTime;
  }
  get overrideScheduledTime(): ScheduledStartTime | undefined {
    return this.values.overrideScheduledTime;
  }
  get prepTime(): PrepTime | undefined {
    return this.values.prepTime;
  }
  get overridePrepTime(): PrepTime | undefined {
    return this.values.overridePrepTime;
  }
  get effectiveStartTime(): ScheduledStartTime | undefined {
    return selectEffectivePlanValue(this.values.scheduledStartTime, this.values.overrideScheduledTime);
  }
  get effectivePrepTime(): PrepTime | undefined {
    return selectEffectivePlanValue(this.values.prepTime, this.values.overridePrepTime);
  }

  // 表示用の既存データにはオフセットなし時刻もあるため、参照時の選択では再検証しない。
  static readEffectiveValues(snapshot: ScheduledGamePlanSnapshot): {
    readonly scheduledStartTime: string | undefined;
    readonly prepTimeSeconds: number | undefined;
  } {
    return {
      scheduledStartTime: selectEffectivePlanValue(snapshot.scheduledStartTime, snapshot.overrideScheduledTime),
      prepTimeSeconds: selectEffectivePlanValue(snapshot.prepTimeSeconds, snapshot.overridePrepTimeSeconds),
    };
  }

  withScheduledStartTime(time: ScheduledStartTime | undefined): ScheduledGamePlan {
    return new ScheduledGamePlan({ ...this.values, scheduledStartTime: time });
  }
  withOverrideScheduledTime(time: ScheduledStartTime | undefined): ScheduledGamePlan {
    return new ScheduledGamePlan({ ...this.values, overrideScheduledTime: time });
  }

  withOverridePrepTime(prepTime: PrepTime | undefined): ScheduledGamePlan {
    return new ScheduledGamePlan({ ...this.values, overridePrepTime: prepTime });
  }
  refreshDefaults(imported: ScheduledGamePlan): ScheduledGamePlan {
    return new ScheduledGamePlan({
      ...this.values,
      scheduledStartTime: imported.scheduledStartTime,
      prepTime: imported.prepTime,
    });
  }

  toSnapshot(): ScheduledGamePlanSnapshot {
    return {
      ...(this.scheduledStartTime === undefined ? {} : { scheduledStartTime: this.scheduledStartTime }),
      ...(this.overrideScheduledTime === undefined ? {} : { overrideScheduledTime: this.overrideScheduledTime }),
      ...(this.prepTime === undefined ? {} : { prepTimeSeconds: this.prepTime }),
      ...(this.overridePrepTime === undefined ? {} : { overridePrepTimeSeconds: this.overridePrepTime }),
    };
  }
}
