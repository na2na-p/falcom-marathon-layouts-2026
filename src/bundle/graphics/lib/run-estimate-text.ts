const pad2 = (value: number): string => value.toString().padStart(2, '0');

export const formatEstimate = (
  estimateSeconds: number | undefined,
): string => {
  if (estimateSeconds === undefined || !Number.isFinite(estimateSeconds)) {
    return '';
  }
  const safeSeconds = Math.max(0, Math.floor(estimateSeconds));
  if (safeSeconds === 0) return '';
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds - hours * 3600) / 60);
  const seconds = safeSeconds - hours * 3600 - minutes * 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
};
