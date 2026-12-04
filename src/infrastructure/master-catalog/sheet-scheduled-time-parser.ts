// 「時間(JST)」列はシートの表示文字列(offset 無し)なので、ホスト TZ に依らず JST(+09:00)として解釈する。
// 本番 container は UTC 稼働のため Date.parse へ丸投げすると、列名と裏腹に全予定が 9 時間ずれてしまう。
// 受理するのはシート表示書式(Y/M/D H:mm[:ss])と offset 明示の ISO 8601 のみ。offset 無し ISO 等の
// 曖昧な書式・空セル・列無しは undefined を返し取込は継続する(時刻の無い game も collect し、
// 後段の LiveSchedule 自動生成では末尾扱い)。
const SHEET_DATETIME =
  /^(\d{4})\/(\d{1,2})\/(\d{1,2}) (\d{1,2}):(\d{2})(?::(\d{2}))?$/;
const ISO_WITH_OFFSET =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

const pad = (value: number, width: number): string =>
  String(value).padStart(width, '0');

export const parseScheduledTime = (raw: string): string | undefined => {
  const text = raw.trim();
  if (text === '') return undefined;

  const sheet = SHEET_DATETIME.exec(text);
  if (sheet !== null) {
    const year = Number(sheet[1]);
    const month = Number(sheet[2]);
    const day = Number(sheet[3]);
    const hour = Number(sheet[4]);
    const minute = Number(sheet[5]);
    // 秒は任意グループ。省略時は 0 として扱う。
    const second = Number(sheet[6] ?? '0');
    const iso = `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}` +
      `T${pad(hour, 2)}:${pad(minute, 2)}:${pad(second, 2)}+09:00`;
    const millis = Date.parse(iso);
    if (Number.isNaN(millis)) return undefined;
    // V8 の Date.parse は 2022-02-31 のような存在しない日付を翌月へ繰り上げて受理するため、
    // 得た instant を JST 壁時計へ戻し入力要素と一致するか確認して繰り上がりを弾く(TZ 非依存)。
    const jstWallClock = new Date(millis + 9 * 60 * 60 * 1000);
    const preservesInput =
      jstWallClock.getUTCFullYear() === year &&
      jstWallClock.getUTCMonth() + 1 === month &&
      jstWallClock.getUTCDate() === day &&
      jstWallClock.getUTCHours() === hour &&
      jstWallClock.getUTCMinutes() === minute &&
      jstWallClock.getUTCSeconds() === second;
    if (!preservesInput) return undefined;
    return new Date(millis).toISOString();
  }

  // offset 明示の ISO 8601 は曖昧さが無いためそのまま受理し UTC へ正規化する。
  if (ISO_WITH_OFFSET.test(text)) {
    const millis = Date.parse(text);
    if (Number.isNaN(millis)) return undefined;
    return new Date(millis).toISOString();
  }

  return undefined;
};
