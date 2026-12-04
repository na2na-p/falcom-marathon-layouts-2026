import type { InfoBarSettings } from '@/domain/infobar/info-bar-settings';
import type { AppError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';

// 情報バー設定の Aggregate 永続化窓口。SSOT は Replicant・システムに 1 つだけ存在する singleton 概念のため
// 識別子による検索を持たない。設定変更は payload が新状態を完全に決定する全置換のため読取(load)を持たず、
// 参照系(run 専用 graphics)は本 interface を経由せず Replicant 購読で直接行う。
export type InfoBarSettingsRepository = {
  // 全置換で確定した新インスタンス(文言・表示モード・切替間隔)を一括で永続化する。
  readonly save: (settings: InfoBarSettings) => Result<void, AppError>;
};
