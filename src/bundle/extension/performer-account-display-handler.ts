// performerAccount:set ハンドラ。
// dashboard → extension の出演者アカウント交互表示周期(秒)設定を受け、handler から
// performerAccountDisplay Replicant へ直接書き出す。集約・UseCase を介さない軽量 UI 設定
// (layoutDisplay / qrCodes と同方針)。
// 失敗時(payload schema 違反・書込例外)は ack で Result.error を返し SSOT は維持する。

import type { PerformerAccountResult } from '@/application/graphics-display-settings-contract';
import { performerAccountSetMessage } from '@/application/graphics-display-settings-contract';
import type { PerformerAccountDisplayDTO } from '@/application/graphics-display-settings-read-contract';
import type { AckLike } from '@/bundle/extension/respond';
import { catchInternal, respondAck } from '@/bundle/extension/respond';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

type PerformerAccountSetHandlerDeps = ErrorReportingDeps & {
  // 書込先 Replicant(SSOT・ハンドラはこのインスタンスのみ書き換える)。
  readonly performerAccountDisplayReplicant: ReplicantValueStore<PerformerAccountDisplayDTO>;
};

export const createPerformerAccountSetHandler =
  (deps: PerformerAccountSetHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(
      () => Promise.resolve(execute(deps, payload)),
      performerAccountSetMessage.name,
      deps.errorReporter,
    );
    respondAck(ack, result);
  };

const execute = (
  deps: PerformerAccountSetHandlerDeps,
  payload: unknown,
): Result<PerformerAccountResult, AppError> => {
  const parsed = performerAccountSetMessage.parse(payload);
  if (isErr(parsed)) return parsed;

  try {
    // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant API は .value への代入で永続化する仕様(外部 SDK 境界)
    deps.performerAccountDisplayReplicant.value = {
      rotationIntervalSeconds: parsed.data.rotationIntervalSeconds,
    };
  } catch (cause) {
    reportSafely(deps.errorReporter, cause, 'performer-account-display-handler');
    return err(
      appError(
        'EXTERNAL',
        'performerAccountDisplay の Replicant 書込に失敗しました',
        cause,
      ),
    );
  }
  return ok({ applied: true });
};
