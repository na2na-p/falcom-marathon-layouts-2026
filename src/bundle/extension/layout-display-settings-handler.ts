// layoutDisplay:set ハンドラ。
// dashboard → extension の日付表示トグルを受け、handler から layoutDisplaySettings Replicant
// へ直接書き出す。情報バーとは独立した軽量 UI 設定で、UseCase/集約を介さない
// (ドメイン外の表示専用設定)。
// 失敗時(payload schema 違反・書込例外)は ack で Result.error を返し SSOT は維持する。

import type { LayoutDisplayResult } from '@/application/graphics-display-settings-contract';
import { layoutDisplaySetMessage } from '@/application/graphics-display-settings-contract';
import type { LayoutDisplaySettingsDTO } from '@/application/graphics-display-settings-read-contract';
import type { AckLike } from '@/bundle/extension/respond';
import { catchInternal, respondAck } from '@/bundle/extension/respond';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

type LayoutDisplaySetHandlerDeps = ErrorReportingDeps & {
  // 書込先 Replicant(SSOT・ハンドラはこのインスタンスのみ書き換える)。
  readonly layoutDisplaySettingsReplicant: ReplicantValueStore<LayoutDisplaySettingsDTO>;
};

export const createLayoutDisplaySetHandler =
  (deps: LayoutDisplaySetHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(
      () => Promise.resolve(execute(deps, payload)),
      layoutDisplaySetMessage.name,
      deps.errorReporter,
    );
    respondAck(ack, result);
  };

const execute = (
  deps: LayoutDisplaySetHandlerDeps,
  payload: unknown,
): Result<LayoutDisplayResult, AppError> => {
  const parsed = layoutDisplaySetMessage.parse(payload);
  if (isErr(parsed)) return parsed;

  try {
    // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant API は .value への代入で永続化する仕様(外部 SDK 境界)
    deps.layoutDisplaySettingsReplicant.value = {
      showDate: parsed.data.showDate,
    };
  } catch (cause) {
    reportSafely(deps.errorReporter, cause, 'layout-display-settings-handler');
    return err(
      appError(
        'EXTERNAL',
        'layoutDisplaySettings の Replicant 書込に失敗しました',
        cause,
      ),
    );
  }
  return ok({ applied: true });
};
