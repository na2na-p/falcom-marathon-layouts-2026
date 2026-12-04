import type { Result } from '@/domain/shared/result';
import { err, ok } from '@/domain/shared/result';

// h:mm(2要素)または h:mm:ss(3要素、先頭 '-' 許容)→ 整数秒。
// 2要素は Sheets の秒省略表示(h:mm)であり、mm:ss(分:秒)として読むと "0:10" が 10 秒になる。
// マラソンの所要時間・準備時間は分が最小粒度で運用されるため、2要素は分の単位を持つ h:mm として
// 解釈する(3要素はこの曖昧性が無いためh:mm:ss)。

const DURATION_PATTERN = /^(-)?(\d+):(\d{1,2})(?::(\d{1,2}))?$/;

export const parseDurationToSeconds = (raw: string): Result<number, string> => {
  const text = raw.trim();
  if (text === '') return err('時間が空です');
  const match = DURATION_PATTERN.exec(text);
  if (match === null) {
    return err(`時間形式が不正です: ${raw}`);
  }
  const negative = match[1] !== undefined;
  const hours = Number(match[2]);
  const minutes = Number(match[3]);
  const seconds = Number(match[4] ?? '0');
  // 分・秒は 60 進の桁のため 0-59 に収める('1:99' のような繰り上がり未整形値を弾く)。
  // 先頭要素(時間部)は 24h 超の EST を許すため上限を設けない。
  if (minutes > 59 || seconds > 59) {
    return err(`時間形式が不正です: ${raw}`);
  }
  const magnitude = hours * 3600 + minutes * 60 + seconds;
  return ok(negative ? -magnitude : magnitude);
};
