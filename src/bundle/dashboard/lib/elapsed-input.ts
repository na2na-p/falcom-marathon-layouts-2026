const TWO_DIGITS = /^\d{2}$/;
const HOURS = /^\d+$/;

export const parseElapsedInput = (input: string): number | undefined => {
  const parts = input.trim().split(':');
  if (parts.length !== 3) return undefined;
  const hoursText = parts[0] ?? '';
  const minutesText = parts[1] ?? '';
  const secondsText = parts[2] ?? '';
  if (
    !HOURS.test(hoursText) ||
    !TWO_DIGITS.test(minutesText) ||
    !TWO_DIGITS.test(secondsText)
  ) {
    return undefined;
  }
  const minutes = Number(minutesText);
  const seconds = Number(secondsText);
  const hours = Number(hoursText);
  if (minutes > 59 || seconds > 59 || !Number.isSafeInteger(hours)) {
    return undefined;
  }
  const total = hours * 3600 + minutes * 60 + seconds;
  return Number.isSafeInteger(total) ? total : undefined;
};

export const formatElapsedInput = (seconds: number): string => {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainder = safeSeconds % 60;
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
};
