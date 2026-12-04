import type { InfoBarSettings, InfoBarSettingsDTO } from '@/domain/infobar/info-bar-settings';
import type { InfoBarSettingsRepository } from '@/domain/repository/info-bar-settings-repository';
import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';
import { reportSafely } from '@/infrastructure/error-reporting/error-reporter';
import type { ErrorReporter } from '@/infrastructure/error-reporting/error-reporter';
import type { ReplicantValueStore } from '@/infrastructure/replicant/replicant-value-store';

// InfoBarSettings 集約の Replicant 永続化実装。システム singleton のため識別子検索を持たない。
// 設定変更は全置換のため読取は持たず、書込(save)のみを提供する。
export class InfoBarSettingsReplicantRepository
  implements InfoBarSettingsRepository
{
  constructor(
    private readonly replicant: ReplicantValueStore<InfoBarSettingsDTO>,
    private readonly errorReporter: ErrorReporter,
  ) {}

  // 集約全置換書込。文言・表示モード・切替間隔の確定状態を一括で永続化する。
  save(settings: InfoBarSettings): Result<void, AppError> {
    try {
      // eslint-disable-next-line functional/immutable-data -- NodeCG Replicant API は .value への代入で永続化する仕様(外部 SDK 境界)
      this.replicant.value = settings.toSnapshot();
      return ok(undefined);
    } catch (cause) {
      reportSafely(this.errorReporter, cause, 'info-bar-settings-replicant-repository');
      return err(
        appError(
          'EXTERNAL',
          'InfoBarSettings の Replicant 書込に失敗しました',
          cause,
        ),
      );
    }
  }
}
