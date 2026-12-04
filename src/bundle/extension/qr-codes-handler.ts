// qrCodes:set ハンドラ。
// dashboard → extension の QR コード URL 設定を受け、handler から qrCodes Replicant へ直接書き出す。
// 集約・UseCase を介さない軽量 UI 設定(layoutDisplay と同方針)。
// 失敗時(payload schema 違反・書込例外)は ack で Result.error を返し SSOT は維持する。

import type { QrCodesResult } from '@/application/graphics-display-settings-contract';
import { qrCodesSetMessage } from '@/application/graphics-display-settings-contract';
import type { QrCodesDTO } from '@/application/graphics-display-settings-read-contract';
import type { CurrentGameIdProjectorLogger } from '@/bundle/extension/current-game-id-projector';
import type { AckLike } from '@/bundle/extension/respond';
import { catchInternal, respondAck } from '@/bundle/extension/respond';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, isErr, ok } from '@/domain/shared/result';
import type { ErrorReportingDeps } from '@/infrastructure/error-reporting/error-reporter';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

type QrCodesSetHandlerDeps = ErrorReportingDeps & {
  // 書込先 Replicant(SSOT・ハンドラはこのインスタンスのみ書き換える)。
  readonly qrCodesReplicant: ReplicantValueStore<QrCodesDTO>;
  // 任意ロガー(欠如時はサイレント)。layout-display-settings-handler と同じ最小契約を共有する。
  readonly logger?: CurrentGameIdProjectorLogger;
};

export const createQrCodesSetHandler =
  (deps: QrCodesSetHandlerDeps) =>
  async (payload: unknown, ack?: AckLike): Promise<void> => {
    const result = await catchInternal(
      () => Promise.resolve(execute(deps, payload)),
      qrCodesSetMessage.name,
      deps.errorReporter,
    );
    respondAck(ack, result);
  };

const execute = (
  deps: QrCodesSetHandlerDeps,
  payload: unknown,
): Result<QrCodesResult, AppError> => {
  const parsed = qrCodesSetMessage.parse(payload);
  if (isErr(parsed)) return parsed;

  try {
    // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant API は .value への代入で永続化する仕様(外部 SDK 境界)
    deps.qrCodesReplicant.value = {
      left: parsed.data.left,
      right: parsed.data.right,
    };
  } catch (cause) {
    reportSafely(deps.errorReporter, cause, 'qr-codes-handler');
    const message = cause instanceof Error ? cause.message : String(cause);
    deps.logger?.warn(`qr-codes-handler: Replicant 書込失敗 ${message}`);
    return err(
      appError(
        'EXTERNAL',
        'qrCodes の Replicant 書込に失敗しました',
        cause,
      ),
    );
  }
  return ok({ applied: true });
};
