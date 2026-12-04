export const projectEndingStart = ({
  lastGameStart,
  estimateSeconds,
  prepTimeSeconds,
}: {
  readonly lastGameStart: string | undefined;
  readonly estimateSeconds: number | undefined;
  readonly prepTimeSeconds: number;
}): string | undefined => {
  if (lastGameStart === undefined || estimateSeconds === undefined) return undefined;
  const millis = Date.parse(lastGameStart) + (estimateSeconds + prepTimeSeconds) * 1000;
  return Number.isFinite(millis) ? new Date(millis).toISOString() : undefined;
};
