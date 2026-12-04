const pad2 = (value: number): string => value.toString().padStart(2, '0');

const toJst = (date: Date): Date => new Date(date.getTime() + 9 * 60 * 60 * 1000);

const formatHhMm = (jst: Date): string =>
  `${pad2(jst.getUTCHours())}:${pad2(jst.getUTCMinutes())}`;

const formatYmdHm = (jst: Date): string => {
  const ymd = `${jst.getUTCFullYear()}/${pad2(jst.getUTCMonth() + 1)}/${pad2(
    jst.getUTCDate(),
  )}`;
  return `${ymd} ${formatHhMm(jst)}`;
};

export const formatNowJst = (now: Date, showDate: boolean): string => {
  const jst = toJst(now);
  return showDate ? formatYmdHm(jst) : formatHhMm(jst);
};

export const formatScheduledStartJst = (
  iso: string | undefined,
  showDate: boolean,
): string => {
  if (iso === undefined) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const jst = toJst(date);
  return showDate ? formatYmdHm(jst) : formatHhMm(jst);
};
