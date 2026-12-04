import type { AppError } from '@/domain/shared/app-error';
import { appError } from '@/domain/shared/app-error';
import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';

// dashboard の overridePlan 入力欄向け: 配信者が ISO 8601 を直接書かずに
// 「yyyy-mm-dd hh:mm:ss (JST 想定)」で入力できるようにするための変換ヘルパ。
// 設計の前提: 本プロジェクトは JST 固定運用のため、offset は +09:00 で常に付与する。
// Date オブジェクトのタイムゾーン処理に依存すると jsdom / node の TZ 設定で破綻するため、
// 変換自体は文字列操作で行う (暦上の有効性検査だけ Date.UTC を使い TZ の影響を排除する)。

const JST_DATETIME_FORMAT_MESSAGE =
  '日付形式が違います: yyyy-mm-dd hh:mm:ss の形で入力してください';

// 半角数字・ハイフン・コロン・スペース 1 個のみを許容する厳密なパターン。
// 全角数字 (０〜９) や T 区切り (ISO 8601) はここで弾く (UX 上のあいまいさを避ける)。
const PATTERN = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/;

const invalidFormat = (): Result<string, AppError> =>
  err(appError('VALIDATION', JST_DATETIME_FORMAT_MESSAGE));

// 'yyyy-mm-dd hh:mm:ss' → 'yyyy-mm-ddThh:mm:ss+09:00' に変換する。
// 形式不正・範囲外・暦上無効な日付 (例: 2026-02-31) はすべて VALIDATION エラーで返す。
export const parseJstDateTimeToIso = (
  input: string,
): Result<string, AppError> => {
  const trimmed = input.trim();
  const match = PATTERN.exec(trimmed);
  if (match === null) return invalidFormat();
  const [, yearStr, monthStr, dayStr, hourStr, minuteStr, secondStr] = match;
  if (
    yearStr === undefined ||
    monthStr === undefined ||
    dayStr === undefined ||
    hourStr === undefined ||
    minuteStr === undefined ||
    secondStr === undefined
  ) {
    return invalidFormat();
  }
  const year = Number.parseInt(yearStr, 10);
  const month = Number.parseInt(monthStr, 10);
  const day = Number.parseInt(dayStr, 10);
  const hour = Number.parseInt(hourStr, 10);
  const minute = Number.parseInt(minuteStr, 10);
  const second = Number.parseInt(secondStr, 10);
  if (month < 1 || month > 12) return invalidFormat();
  if (day < 1 || day > 31) return invalidFormat();
  if (hour > 23) return invalidFormat();
  if (minute > 59) return invalidFormat();
  if (second > 59) return invalidFormat();
  // 暦上の存在検証 (うるう年や月末日数のずれを弾く)。
  // UTC で構築するため、ローカル TZ の影響を受けずに「入力値が再構成できるか」だけを見られる。
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  const date = new Date(ms);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return invalidFormat();
  }
  return ok(
    `${yearStr}-${monthStr}-${dayStr}T${hourStr}:${minuteStr}:${secondStr}+09:00`,
  );
};
