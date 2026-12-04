import type { InfoBarDisplayMode } from '@/domain/infobar/info-bar-display-mode';
import { InfoBarSettings } from '@/domain/infobar/info-bar-settings';
import type { InfoBarSettingsRepository } from '@/domain/repository/info-bar-settings-repository';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { isErr } from '@/domain/shared/result';

// DI 用の依存定義。情報バー設定は singleton 集約のため Repository のみで完結する。
type UpdateInfoBarSettingsUseCaseDeps = {
  readonly repository: InfoBarSettingsRepository;
};

// 情報バー設定の全置換アトミック適用。
// payload(items・mode・rotationIntervalSeconds)が新状態を完全に決定するため、
// 現在値の load を介さず InfoBarSettings.create で新集約を一括構築する。不変条件
// (rotation 時のみ rotationInterval が正・空配列も許容) の検証は InfoBarSettings に委譲し、
// 失敗時は Repository に一切触れず Replicant の直近状態を維持する。save は成功時の 1 回のみ。
export class UpdateInfoBarSettingsUseCase {
  constructor(private readonly deps: UpdateInfoBarSettingsUseCaseDeps) {}

  replace(
    items: readonly string[],
    mode: InfoBarDisplayMode,
    rotationIntervalSeconds?: number,
  ): Promise<Result<void, AppError>> {
    const created = InfoBarSettings.create(items, mode, rotationIntervalSeconds);
    if (isErr(created)) return Promise.resolve(created);
    return Promise.resolve(this.deps.repository.save(created.data));
  }
}
