// infobar:set ハンドラ。dashboard → extension の情報バー設定操作を受け、
// UpdateInfoBarSettingsUseCase を実行して ack で Result を返す。
// payload(mode・items・rotationIntervalSeconds)が新状態を完全に決定するため、
// 全置換をアトミックに 1 回で適用する(検証失敗時は一切保存せず直近の Replicant 状態を維持・
// rotation 時の interval 必須などの不変条件は集約に委譲)。
// 情報バーには再計算/ミラー連鎖は不要(独立・トリガーなし)。

import type { InfoBarResult } from '@/application/info-bar-settings-contract';
import { infoBarSetMessage } from '@/application/info-bar-settings-contract';
import type { UpdateInfoBarSettingsUseCase } from '@/application/update-info-bar-settings-use-case';
import type { AckLike } from '@/bundle/extension/respond';
import { catchInternal, respondAck } from '@/bundle/extension/respond';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr, ok } from '@/domain/shared/result';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';

type InfoBarSetHandlerDeps = ErrorReportingDeps & {
  readonly updateInfoBarSettingsUseCase: UpdateInfoBarSettingsUseCase;
};

export const createInfoBarSetHandler =
  (deps: InfoBarSetHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(
      () => execute(deps, payload),
      infoBarSetMessage.name,
      deps.errorReporter,
    );
    respondAck(ack, result);
  };

const execute = async (
  deps: InfoBarSetHandlerDeps,
  payload: unknown,
): Promise<Result<InfoBarResult, AppError>> => {
  const parsed = infoBarSetMessage.parse(payload);
  if (isErr(parsed)) return parsed;

  const replaced = await deps.updateInfoBarSettingsUseCase.replace(
    parsed.data.items,
    parsed.data.mode,
    parsed.data.rotationIntervalSeconds,
  );
  if (isErr(replaced)) return replaced;

  return ok({ applied: true });
};
